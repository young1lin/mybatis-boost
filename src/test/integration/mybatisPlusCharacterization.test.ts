/**
 * Covers MyBatis-Plus and mapper-inheritance navigation.
 *
 * AMapper<T> extends BaseMapper<T> and declares selectByPK; BMapper/CMapper
 * extend AMapper and back selectByPK with XML.
 */
import * as assert from 'assert';
import * as vscode from 'vscode';
import { isMyBatisMapper } from '../../navigator';
import { waitForJavaServer } from '../../utils/javaExtensionAPI';
import { isJavaSourceUri, normalizeDefinitionLocations } from '../../utils/javaMethodHierarchy';
import { setupJavaProject, initFixture } from '../helpers/javaProjectFixture';

/** Open a file, place the cursor on the first occurrence of `needle`, run definitions. */
async function definitionsOnNeedle(
    filePath: string,
    needle: string
): Promise<{ locs: vscode.Location[]; threw: boolean; error?: unknown }> {
    const doc = await vscode.workspace.openTextDocument(filePath);
    await vscode.window.showTextDocument(doc);
    const idx = doc.getText().indexOf(needle);
    assert.ok(idx > -1, `needle not found: ${needle}`);
    const pos = doc.positionAt(idx);
    try {
        const locs =
            (await vscode.commands.executeCommand<vscode.Location[]>(
                'vscode.executeDefinitionProvider',
                doc.uri,
                pos
            )) || [];
        return { locs, threw: false };
    } catch (e) {
        return { locs: [], threw: true, error: e };
    }
}

/** Wait until the Java model can resolve a type token to source. */
async function waitForJavaDefinition(
    filePath: string,
    needle: string,
    timeoutMs: number
): Promise<void> {
    const doc = await vscode.workspace.openTextDocument(filePath);
    await vscode.window.showTextDocument(doc);
    const index = doc.getText().lastIndexOf(needle);
    assert.ok(index > -1, `Java type token not found: ${needle}`);
    const position = doc.positionAt(index);
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
        let attemptTimer: NodeJS.Timeout | undefined;
        try {
            const definitions = await Promise.race([
                Promise.resolve(vscode.commands.executeCommand<
                    vscode.Definition | vscode.LocationLink[]
                >('vscode.executeDefinitionProvider', doc.uri, position)),
                new Promise<undefined>(resolve => {
                    attemptTimer = setTimeout(() => resolve(undefined), 10000);
                })
            ]);
            if (definitions) {
                const locations = normalizeDefinitionLocations(definitions);
                if (locations.some(location => isJavaSourceUri(location.uri))) {
                    return;
                }
            }
        } finally {
            if (attemptTimer) {
                clearTimeout(attemptTimer);
            }
        }
        await new Promise(resolve => setTimeout(resolve, 500));
    }

    throw new Error(`Timed out waiting for Java definition of ${needle}`);
}

suite('MyBatis-Plus and inherited mapper navigation', () => {
    const fixture = setupJavaProject();
    const { fileMapper, paths, dispose } = fixture;
    let originalUseDefinitionProvider: boolean | undefined;

    suiteSetup(async function () {
        this.timeout(30000);
        await initFixture(fixture);
        // Java->XML F12 navigation is only registered in DefinitionProvider mode
        // (default is CodeLens). Toggle it on for the Java->XML assertions.
        const config = vscode.workspace.getConfiguration('mybatis-boost');
        originalUseDefinitionProvider = config.inspect<boolean>('useDefinitionProvider')?.workspaceValue;
        await config.update('useDefinitionProvider', true, vscode.ConfigurationTarget.Workspace);
    });
    suiteTeardown(async () => {
        await vscode.workspace
            .getConfiguration('mybatis-boost')
            .update('useDefinitionProvider', originalUseDefinitionProvider, vscode.ConfigurationTarget.Workspace);
        dispose();
    });

    test('MpUserMapper (@Mapper) IS detected and its XML is associated', async function () {
        this.timeout(10000);
        const xml = await fileMapper.getXmlPath(paths.mpUserMapperJava);
        assert.ok(
            xml && xml.replace(/\\/g, '/').endsWith('/MpUserMapper.xml'),
            `MP mapper with @Mapper should resolve; got ${xml}`
        );
    });

    test('in-body custom method selectByName IS navigable (Java -> XML)', async function () {
        this.timeout(15000);
        const { locs, threw } = await definitionsOnNeedle(paths.mpUserMapperJava, 'selectByName');
        assert.strictEqual(threw, false, 'navigation must not throw');
        assert.ok(
            locs.some(l => l.uri.fsPath.replace(/\\/g, '/').endsWith('/MpUserMapper.xml')),
            'custom in-body method should navigate to its XML'
        );
    });

    test('BareMpMapper (no @Mapper, baomidou import only) is NOT detected', async function () {
        this.timeout(10000);
        // Assert directly on the detection layer — independent of XML association.
        // (getXmlPath returns null here regardless, because there is no BareMpMapper.xml,
        // which would mask a future detection fix.)
        const detected = await isMyBatisMapper(paths.bareMpMapperJava);
        // KNOWN-GAP: detection does not recognize com.baomidou imports without @Mapper.
        assert.strictEqual(detected, false, 'TODO(mp-support): bare MP mapper should be detected');
    });

    test('XML selectById -> inherited BaseMapper method through Java LS', async function () {
        this.timeout(90000);
        if (!vscode.extensions.getExtension('redhat.java')) {
            this.skip();
        }
        if (!await waitForJavaServer(30000)) {
            this.skip();
        }

        // serverReady() can complete while Maven import/build jobs still run.
        // Wait for a real Java/JDT definition before exercising the bounded
        // XML navigation request.
        await waitForJavaDefinition(paths.mpUserMapperJava, 'BaseMapper', 60000);

        const { locs, threw } = await definitionsOnNeedle(paths.mpUserMapperXml, 'selectById');
        assert.strictEqual(threw, false, 'navigation must not throw for inherited MP methods');
        const baseMapperLocation = locs.find(l =>
            l.uri.scheme === 'jdt' && l.uri.toString().includes('BaseMapper')
        );
        assert.ok(baseMapperLocation, 'selectById should resolve to dependency BaseMapper source');

        const baseMapperDocument = await vscode.workspace.openTextDocument(baseMapperLocation.uri);
        assert.ok(
            baseMapperDocument.lineAt(baseMapperLocation.range.start.line).text.includes('selectById'),
            `resolved BaseMapper line should declare selectById; got ${baseMapperLocation.uri.toString()}`
        );
    });

    // ---- Multi-level mapper inheritance (AMapper -> BMapper / CMapper) ----

    test('BMapper (@Mapper) IS detected and its XML is associated', async function () {
        this.timeout(10000);
        const xml = await fileMapper.getXmlPath(paths.bMapperJava);
        assert.ok(
            xml && xml.replace(/\\/g, '/').endsWith('/BMapper.xml'),
            `BMapper should resolve its XML; got ${xml}`
        );
    });

    test('CMapper (@Mapper) IS detected and its XML is associated', async function () {
        this.timeout(10000);
        const xml = await fileMapper.getXmlPath(paths.cMapperJava);
        assert.ok(
            xml && xml.replace(/\\/g, '/').endsWith('/CMapper.xml'),
            `CMapper should resolve its XML; got ${xml}`
        );
    });

    test('BMapper.xml selectByPK -> inherited AMapper method', async function () {
        this.timeout(15000);
        const { locs, threw } = await definitionsOnNeedle(paths.bMapperXml, 'selectByPK');
        assert.strictEqual(threw, false, 'navigation must not throw across mapper inheritance');
        const resolvedToAMapper = locs.some(l =>
            l.uri.fsPath.replace(/\\/g, '/').endsWith('/AMapper.java')
        );
        assert.ok(
            resolvedToAMapper,
            'BMapper.xml selectByPK should resolve to AMapper.selectByPK'
        );
    });

    test('CMapper.xml selectByPK -> child redeclaration before AMapper', async function () {
        this.timeout(15000);
        const { locs, threw } = await definitionsOnNeedle(paths.cMapperXml, 'selectByPK');
        assert.strictEqual(threw, false, 'navigation must not throw for a redeclared method');
        assert.ok(
            locs.some(l => l.uri.fsPath.replace(/\\/g, '/').endsWith('/CMapper.java')),
            'CMapper.xml selectByPK should resolve to the nearest CMapper declaration'
        );
        assert.ok(
            !locs.some(l => l.uri.fsPath.replace(/\\/g, '/').endsWith('/AMapper.java')),
            'the inherited AMapper declaration must not win over CMapper'
        );
    });
});
