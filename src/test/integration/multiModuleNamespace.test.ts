/**
 * Integration tests for multi-module MyBatis namespace handling.
 * multi-module-test has order-module + payment-module, both declaring an
 * identical `...CommonMapper` namespace (a known limitation: first match wins).
 */
import * as assert from 'assert';
import { setupJavaProject, initFixture } from '../helpers/javaProjectFixture';

suite('Multi-module namespace collision', () => {
    const fixture = setupJavaProject();
    const { fileMapper, paths, dispose } = fixture;

    suiteSetup(async function () {
        this.timeout(30000);
        await initFixture(fixture);
    });
    suiteTeardown(() => dispose());

    test('shared CommonMapper namespace resolves to exactly one CommonMapper.xml', async function () {
        this.timeout(10000);
        const xml = await fileMapper.getXmlPath(paths.orderCommonMapperJava);
        assert.ok(xml, 'expected a resolved XML for CommonMapper');
        assert.ok(
            xml.endsWith('CommonMapper.xml'),
            `expected CommonMapper.xml, got ${xml}`
        );
    });

    test('distinct OrderMapper namespace resolves to its own XML', async function () {
        this.timeout(10000);
        const xml = await fileMapper.getXmlPath(paths.orderMapperJava);
        assert.ok(
            xml && xml.endsWith('OrderMapper.xml'),
            `expected OrderMapper.xml, got ${xml}`
        );
    });

    test('distinct PaymentMapper namespace resolves to its own XML', async function () {
        this.timeout(10000);
        const xml = await fileMapper.getXmlPath(paths.paymentMapperJava);
        assert.ok(
            xml && xml.endsWith('PaymentMapper.xml'),
            `expected PaymentMapper.xml, got ${xml}`
        );
    });
});
