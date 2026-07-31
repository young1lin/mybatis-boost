/**
 * Shared fixture helper for the java-project integration tests.
 * Resolves fixture paths from the extension path and builds an initialized FileMapper.
 */
import * as path from 'path';
import * as vscode from 'vscode';
import { FileMapper } from '../../navigator';
import { createMockContext } from './testSetup';

export interface JavaProjectPaths {
    multiModuleRoot: string;
    orderCommonMapperJava: string;
    paymentCommonMapperJava: string;
    orderMapperJava: string;
    paymentMapperJava: string;
    integrationRoot: string;
    userMapperJava: string;
    userMapperXml: string;
    roleMapperJava: string;
    roleMapperXml: string;
    permissionMapperJava: string;
    permissionMapperXml: string;
    inheritanceMapperJava: string;
    inheritanceMapperXml: string;
    mpUserMapperJava: string;
    mpUserMapperXml: string;
    bareMpMapperJava: string;
    aMapperJava: string;
    bMapperJava: string;
    cMapperJava: string;
    bMapperXml: string;
    cMapperXml: string;
}

export interface JavaProjectFixture {
    fileMapper: FileMapper;
    paths: JavaProjectPaths;
    dispose(): void;
}

const INTEG_MAPPER_DIR = path.join(
    'src', 'main', 'java', 'com', 'young1lin', 'mybatis', 'boost', 'integration', 'test', 'mapper'
);
const MULTI_MAPPER_DIR = path.join(
    'src', 'main', 'java', 'com', 'young1lin', 'mybatis', 'boost', 'multi', 'mapper'
);
const RES_MAPPER = path.join('src', 'main', 'resources', 'mapper');
const RES_MYBATIS = path.join('src', 'main', 'resources', 'mybatis');

export function setupJavaProject(cacheSize = 1000): JavaProjectFixture {
    const extensionPath =
        vscode.extensions.getExtension('young1lin.mybatis-boost')?.extensionPath || process.cwd();
    const base = path.join(extensionPath, 'src', 'test', 'fixtures', 'java-project');
    const multi = path.join(base, 'multi-module-test');
    const integ = path.join(base, 'integration-test');

    const context = createMockContext(extensionPath);
    const fileMapper = new FileMapper(context, cacheSize);

    const paths: JavaProjectPaths = {
        multiModuleRoot: multi,
        orderCommonMapperJava: path.join(multi, 'order-module', MULTI_MAPPER_DIR, 'CommonMapper.java'),
        paymentCommonMapperJava: path.join(multi, 'payment-module', MULTI_MAPPER_DIR, 'CommonMapper.java'),
        orderMapperJava: path.join(multi, 'order-module', MULTI_MAPPER_DIR, 'OrderMapper.java'),
        paymentMapperJava: path.join(multi, 'payment-module', MULTI_MAPPER_DIR, 'PaymentMapper.java'),
        integrationRoot: integ,
        userMapperJava: path.join(integ, INTEG_MAPPER_DIR, 'UserMapper.java'),
        userMapperXml: path.join(integ, INTEG_MAPPER_DIR, 'UserMapper.xml'),
        roleMapperJava: path.join(integ, INTEG_MAPPER_DIR, 'RoleMapper.java'),
        roleMapperXml: path.join(integ, RES_MAPPER, 'RoleMapper.xml'),
        permissionMapperJava: path.join(integ, INTEG_MAPPER_DIR, 'PermissionMapper.java'),
        permissionMapperXml: path.join(integ, RES_MYBATIS, 'PermissionMapper.xml'),
        inheritanceMapperJava: path.join(integ, INTEG_MAPPER_DIR, 'InheritanceNavigationMapper.java'),
        inheritanceMapperXml: path.join(integ, RES_MAPPER, 'InheritanceNavigationMapper.xml'),
        mpUserMapperJava: path.join(integ, INTEG_MAPPER_DIR, 'MpUserMapper.java'),
        mpUserMapperXml: path.join(integ, RES_MAPPER, 'MpUserMapper.xml'),
        bareMpMapperJava: path.join(integ, INTEG_MAPPER_DIR, 'BareMpMapper.java'),
        aMapperJava: path.join(integ, INTEG_MAPPER_DIR, 'AMapper.java'),
        bMapperJava: path.join(integ, INTEG_MAPPER_DIR, 'BMapper.java'),
        cMapperJava: path.join(integ, INTEG_MAPPER_DIR, 'CMapper.java'),
        bMapperXml: path.join(integ, RES_MAPPER, 'BMapper.xml'),
        cMapperXml: path.join(integ, RES_MAPPER, 'CMapper.xml'),
    };

    return {
        fileMapper,
        paths,
        dispose: () => fileMapper.dispose(),
    };
}

/** Await this in suiteSetup before using fileMapper. */
export async function initFixture(fixture: JavaProjectFixture): Promise<void> {
    await fixture.fileMapper.initialize();
}
