/**
 * Verifies XML discovery across the three fixture locations:
 *  - UserMapper.xml co-located next to the .java
 *  - RoleMapper.xml / InheritanceNavigationMapper.xml under src/main/resources/mapper/
 *  - PermissionMapper.xml under src/main/resources/mybatis/ (custom dir)
 */
import * as assert from 'assert';
import { setupJavaProject, initFixture } from '../helpers/javaProjectFixture';

suite('XML discovery paths', () => {
    const fixture = setupJavaProject();
    const { fileMapper, paths, dispose } = fixture;

    suiteSetup(async function () {
        this.timeout(30000);
        await initFixture(fixture);
    });
    suiteTeardown(() => dispose());

    test('co-located UserMapper.xml (same dir as .java) is found', async function () {
        this.timeout(10000);
        const xml = await fileMapper.getXmlPath(paths.userMapperJava);
        assert.strictEqual(
            xml,
            paths.userMapperXml,
            `expected co-located UserMapper.xml, got ${xml}`
        );
    });

    test('RoleMapper.xml under resources/mapper/ is found', async function () {
        this.timeout(10000);
        const xml = await fileMapper.getXmlPath(paths.roleMapperJava);
        assert.strictEqual(xml, paths.roleMapperXml, `got ${xml}`);
    });

    test('PermissionMapper.xml under custom resources/mybatis/ dir is found', async function () {
        this.timeout(10000);
        const xml = await fileMapper.getXmlPath(paths.permissionMapperJava);
        // KNOWN-GAP candidate: if the custom mybatis/ dir is not in the search
        // path, this resolves to null. If so, relax to assert.ok(xml) + TODO.
        assert.strictEqual(
            xml,
            paths.permissionMapperXml,
            `custom mybatis/ dir not resolved; got ${xml}`
        );
    });

    test('InheritanceNavigationMapper.xml under resources/mapper/ is found', async function () {
        this.timeout(10000);
        const xml = await fileMapper.getXmlPath(paths.inheritanceMapperJava);
        assert.strictEqual(xml, paths.inheritanceMapperXml, `got ${xml}`);
    });
});
