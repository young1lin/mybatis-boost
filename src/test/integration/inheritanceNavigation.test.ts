/**
 * Verifies navigation/validation across the 3-level inheritance chain:
 *   NavigationBaseEntity<ID> -> NavigationAuditEntity -> NavigationTaskQuery
 * Per the resultMap expectations documented in InheritanceNavigationMapper.xml.
 */
import * as assert from 'assert';
import * as vscode from 'vscode';
import { setupJavaProject } from '../helpers/javaProjectFixture';

async function propertyDefinitions(xmlPath: string, propName: string): Promise<vscode.Location[]> {
    const doc = await vscode.workspace.openTextDocument(xmlPath);
    await vscode.window.showTextDocument(doc);
    const text = doc.getText();
    const match = text.match(new RegExp(`property="(${propName})"`));
    assert.ok(match, `${propName} property not found in XML`);
    // Cursor on the property VALUE (mirrors the existing definitionProviders test).
    const pos = doc.positionAt(match.index! + match[0].indexOf(propName));
    return (
        (await vscode.commands.executeCommand<vscode.Location[]>(
            'vscode.executeDefinitionProvider',
            doc.uri,
            pos
        )) || []
    );
}

function targetsEntity(locs: vscode.Location[], entityFile: string): boolean {
    return locs.some(l => l.uri.fsPath.replace(/\\/g, '/').endsWith(`/inheritance/${entityFile}.java`));
}

suite('Inheritance navigation', () => {
    const { paths } = setupJavaProject();

    test('property "id" (2 levels up) -> NavigationBaseEntity', async function () {
        this.timeout(15000);
        const locs = await propertyDefinitions(paths.inheritanceMapperXml, 'id');
        assert.ok(
            targetsEntity(locs, 'base/NavigationBaseEntity'),
            `expected NavigationBaseEntity; got ${JSON.stringify(locs.map(l => l.uri.fsPath))}`
        );
    });

    test('property "updatedBy" (1 level up) -> NavigationAuditEntity', async function () {
        this.timeout(15000);
        const locs = await propertyDefinitions(paths.inheritanceMapperXml, 'updatedBy');
        assert.ok(
            targetsEntity(locs, 'audit/NavigationAuditEntity'),
            `expected NavigationAuditEntity; got ${JSON.stringify(locs.map(l => l.uri.fsPath))}`
        );
    });

    test('property "fieldA" (nearest declaration wins) -> NavigationAuditEntity', async function () {
        this.timeout(15000);
        const locs = await propertyDefinitions(paths.inheritanceMapperXml, 'fieldA');
        assert.ok(
            targetsEntity(locs, 'audit/NavigationAuditEntity'),
            `expected NavigationAuditEntity (shadowing); got ${JSON.stringify(locs.map(l => l.uri.fsPath))}`
        );
    });

    test('property "taskName" (current class) -> NavigationTaskQuery', async function () {
        this.timeout(15000);
        const locs = await propertyDefinitions(paths.inheritanceMapperXml, 'taskName');
        assert.ok(
            targetsEntity(locs, 'query/NavigationTaskQuery'),
            `expected NavigationTaskQuery; got ${JSON.stringify(locs.map(l => l.uri.fsPath))}`
        );
    });

    test('no false diagnostic for inherited params in countByCondition', async function () {
        this.timeout(15000);
        // countByCondition (parameterType=NavigationTaskQuery) references
        // #{createdBy}/#{updatedBy}/#{fieldA}, all inherited from the hierarchy.
        const doc = await vscode.workspace.openTextDocument(paths.inheritanceMapperXml);
        await vscode.window.showTextDocument(doc);
        await new Promise(r => setTimeout(r, 2000));
        const diags = vscode.languages.getDiagnostics(doc.uri);
        // Any diagnostic complaining about these inherited params would be a false positive.
        const falsePositives = diags.filter(d => {
            const touched = doc.getText(d.range);
            return /createdBy|updatedBy|fieldA/.test(touched);
        });
        assert.strictEqual(
            falsePositives.length,
            0,
            `unexpected diagnostics on inherited params: ${JSON.stringify(
                falsePositives.map(d => ({ msg: d.message, range: doc.getText(d.range) })),
                null,
                2
            )}`
        );
    });
});
