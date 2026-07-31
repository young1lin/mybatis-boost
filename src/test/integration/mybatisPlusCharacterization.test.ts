/**
 * Characterizes CURRENT MyBatis-Plus navigation behavior (no parser changes here).
 * Each KNOWN-GAP pins today's behavior; flip to positive when MP support lands.
 *
 * Also covers multi-level mapper inheritance: AMapper<T> extends BaseMapper<T>
 * declares selectByPK; BMapper/CMapper extend AMapper and back selectByPK with XML.
 */
import * as assert from 'assert';
import * as vscode from 'vscode';
import { isMyBatisMapper } from '../../navigator';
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

suite('MyBatis-Plus characterization (current behavior)', () => {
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

    test('XML selectById (inherited BaseMapper) -> Java: graceful, no throw / no false target', async function () {
        this.timeout(15000);
        // KNOWN-GAP: selectById is inherited from BaseMapper, not in the interface body,
        // so XML->Java cannot locate it. It must degrade gracefully.
        const { locs, threw } = await definitionsOnNeedle(paths.mpUserMapperXml, 'selectById');
        assert.strictEqual(threw, false, 'navigation must not throw for inherited MP methods');
        const wrongTarget = locs.find(l =>
            l.uri.fsPath.replace(/\\/g, '/').endsWith('/MpUserMapper.java')
        );
        assert.ok(
            !wrongTarget,
            'TODO(mp-support): should resolve inherited selectById, not be absent/misrouted'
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

    test('BMapper.xml selectByPK (inherited from AMapper) -> Java: graceful, no throw', async function () {
        this.timeout(15000);
        // KNOWN-GAP: selectByPK is declared in AMapper, inherited by BMapper. Method
        // extraction does not follow `extends AMapper`, so BMapper.xml's selectByPK
        // cannot navigate back to AMapper.selectByPK today.
        const { locs, threw } = await definitionsOnNeedle(paths.bMapperXml, 'selectByPK');
        assert.strictEqual(threw, false, 'navigation must not throw across mapper inheritance');
        const resolvedToAMapper = locs.some(l =>
            l.uri.fsPath.replace(/\\/g, '/').endsWith('/AMapper.java')
        );
        assert.ok(
            !resolvedToAMapper,
            'TODO(mapper-inheritance): BMapper.xml selectByPK should resolve to AMapper.selectByPK'
        );
    });
});
