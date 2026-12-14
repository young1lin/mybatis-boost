import * as assert from 'assert';
import * as vscode from 'vscode';
import {
    JavaMethodHierarchyDependencies,
    JavaMethodHierarchyResolver,
    isJavaSourceUri,
    normalizeDefinitionLocations
} from '../../utils/javaMethodHierarchy';

interface TestGraph {
    root: vscode.Uri;
    documents: Map<string, string>;
    classFiles: Map<string, vscode.Uri>;
}

function javaUri(name: string): vscode.Uri {
    return vscode.Uri.file(`/workspace/${name}.java`);
}

function virtualUri(name: string): vscode.Uri {
    return {
        scheme: 'jdt',
        authority: 'contents',
        path: `/dependency/${name}.class`,
        query: '',
        fragment: '',
        fsPath: '',
        with: () => virtualUri(name),
        toJSON: () => ({}),
        toString: () => `jdt://contents/dependency/${name}.class`
    } as vscode.Uri;
}

function createGraph(rootSource: string): TestGraph {
    const root = javaUri('RootMapper');
    return {
        root,
        documents: new Map([[root.toString(), rootSource]]),
        classFiles: new Map()
    };
}

function addWorkspaceInterface(
    graph: TestGraph,
    name: string,
    source: string
): vscode.Uri {
    const uri = javaUri(name);
    graph.documents.set(uri.toString(), source);
    graph.classFiles.set(`com.example.${name}`, uri);
    return uri;
}

function createDependencies(
    graph: TestGraph,
    overrides: Partial<JavaMethodHierarchyDependencies> = {}
): JavaMethodHierarchyDependencies {
    return {
        openDocument: async uri => {
            const content = graph.documents.get(uri.toString());
            if (content === undefined) {
                throw new Error(`Missing test document: ${uri.toString()}`);
            }
            return { uri, getText: () => content };
        },
        resolveFullyQualifiedType: async (_javaPath, typeName) =>
            typeName.includes('.') ? typeName : `com.example.${typeName}`,
        findJavaClassFile: async className => graph.classFiles.get(className) || null,
        isJavaLSReady: async () => false,
        executeDefinitionProvider: async () => undefined,
        ...overrides
    };
}

function selectedText(location: vscode.Location, graph: TestGraph): string {
    const content = graph.documents.get(location.uri.toString())!;
    const line = content.split('\n')[location.range.start.line];
    return line.substring(location.range.start.character, location.range.end.character);
}

describe('JavaMethodHierarchyResolver', () => {
    it('prefers a direct child declaration without resolving parents', async () => {
        const graph = createGraph(`
public interface RootMapper extends ParentMapper {
    Object findOne(Long id);
}
`);
        let parentResolutionCalls = 0;
        const dependencies = createDependencies(graph, {
            resolveFullyQualifiedType: async () => {
                parentResolutionCalls++;
                return 'com.example.ParentMapper';
            }
        });

        const location = await new JavaMethodHierarchyResolver(dependencies)
            .findMethod(graph.root, 'RootMapper', 'findOne');

        assert.ok(location);
        assert.strictEqual(location.uri.toString(), graph.root.toString());
        assert.strictEqual(selectedText(location, graph), 'findOne');
        assert.strictEqual(parentResolutionCalls, 0);
    });

    it('searches breadth-first so a nearer parent wins over an earlier grandparent', async () => {
        const graph = createGraph(`
public interface RootMapper extends LeftMapper, RightMapper {}
`);
        addWorkspaceInterface(graph, 'LeftMapper', `
public interface LeftMapper extends GrandMapper {}
`);
        const right = addWorkspaceInterface(graph, 'RightMapper', `
public interface RightMapper {
    Object inheritedMethod(Long id);
}
`);
        addWorkspaceInterface(graph, 'GrandMapper', `
public interface GrandMapper {
    Object inheritedMethod(Long id);
}
`);

        const location = await new JavaMethodHierarchyResolver(createDependencies(graph))
            .findMethod(graph.root, 'RootMapper', 'inheritedMethod');

        assert.ok(location);
        assert.strictEqual(location.uri.toString(), right.toString());
    });

    it('uses source order to break ties between parents at the same depth', async () => {
        const graph = createGraph(`
public interface RootMapper extends FirstMapper, SecondMapper {}
`);
        const first = addWorkspaceInterface(graph, 'FirstMapper', `
public interface FirstMapper { Object shared(Long id); }
`);
        addWorkspaceInterface(graph, 'SecondMapper', `
public interface SecondMapper { Object shared(Long id); }
`);

        const location = await new JavaMethodHierarchyResolver(createDependencies(graph))
            .findMethod(graph.root, 'RootMapper', 'shared');

        assert.ok(location);
        assert.strictEqual(location.uri.toString(), first.toString());
    });

    it('stops cycles and respects the configured depth limit', async () => {
        const graph = createGraph(`
public interface RootMapper extends ParentMapper {}
`);
        addWorkspaceInterface(graph, 'ParentMapper', `
public interface ParentMapper extends RootMapper, DeepMapper {}
`);
        addWorkspaceInterface(graph, 'DeepMapper', `
public interface DeepMapper { Object tooDeep(Long id); }
`);
        graph.classFiles.set('com.example.RootMapper', graph.root);

        const location = await new JavaMethodHierarchyResolver(
            createDependencies(graph),
            { maxDepth: 1 }
        ).findMethod(graph.root, 'RootMapper', 'tooDeep');

        assert.strictEqual(location, null);
    });

    it('uses Java LS for an external parent and ignores XML definition results', async () => {
        const graph = createGraph(`
import com.baomidou.mybatisplus.core.mapper.BaseMapper;
public interface RootMapper extends BaseMapper<Object> {}
`);
        const baseMapper = virtualUri('BaseMapper');
        graph.documents.set(baseMapper.toString(), `
public interface BaseMapper<T> {
    T selectById(java.io.Serializable id);
}
`);
        let definitionCalls = 0;
        const xmlLocation = new vscode.Location(
            vscode.Uri.file('/workspace/RootMapper.xml'),
            new vscode.Position(0, 0)
        );
        const javaLocation = new vscode.Location(
            baseMapper,
            new vscode.Range(1, 6, 1, 16)
        );
        const dependencies = createDependencies(graph, {
            resolveFullyQualifiedType: async () => 'com.baomidou.mybatisplus.core.mapper.BaseMapper',
            isJavaLSReady: async () => true,
            executeDefinitionProvider: async () => {
                definitionCalls++;
                return [xmlLocation, javaLocation];
            }
        });

        const location = await new JavaMethodHierarchyResolver(dependencies)
            .findMethod(graph.root, 'RootMapper', 'selectById');

        assert.ok(location);
        assert.strictEqual(location.uri.toString(), baseMapper.toString());
        assert.strictEqual(selectedText(location, graph), 'selectById');
        assert.strictEqual(definitionCalls, 1);
    });

    it('returns null when Java LS is unavailable or exceeds its budget', async () => {
        const graph = createGraph(`
public interface RootMapper extends ExternalMapper {}
`);
        let definitionCalls = 0;
        const unavailable = createDependencies(graph, {
            isJavaLSReady: async () => false,
            executeDefinitionProvider: async () => {
                definitionCalls++;
                return undefined;
            }
        });

        const unavailableResult = await new JavaMethodHierarchyResolver(unavailable)
            .findMethod(graph.root, 'RootMapper', 'missing');
        assert.strictEqual(unavailableResult, null);
        assert.strictEqual(definitionCalls, 0);

        const timeout = createDependencies(graph, {
            isJavaLSReady: async () => true,
            executeDefinitionProvider: () => new Promise(() => {})
        });
        const startedAt = Date.now();
        const timeoutResult = await new JavaMethodHierarchyResolver(
            timeout,
            { javaLsBudgetMs: 10 }
        ).findMethod(graph.root, 'RootMapper', 'missing');

        assert.strictEqual(timeoutResult, null);
        assert.ok(Date.now() - startedAt < 1000, 'timeout should be bounded');
    });

    it('degrades gracefully when Java LS readiness rejects', async () => {
        const graph = createGraph(`
public interface RootMapper extends ExternalMapper {}
`);
        const dependencies = createDependencies(graph, {
            isJavaLSReady: async () => {
                throw new Error('Java extension activation failed');
            }
        });

        const location = await new JavaMethodHierarchyResolver(dependencies)
            .findMethod(graph.root, 'RootMapper', 'missing');

        assert.strictEqual(location, null);
    });

    it('honors an already-cancelled navigation request', async () => {
        const graph = createGraph('public interface RootMapper {}');
        let openCalls = 0;
        const dependencies = createDependencies(graph, {
            openDocument: async uri => {
                openCalls++;
                return { uri, getText: () => graph.documents.get(uri.toString())! };
            }
        });
        const token = { isCancellationRequested: true } as vscode.CancellationToken;

        const location = await new JavaMethodHierarchyResolver(dependencies)
            .findMethod(graph.root, 'RootMapper', 'anything', token);

        assert.strictEqual(location, null);
        assert.strictEqual(openCalls, 0);
    });

    it('bounds resolveFullyQualifiedType within the Java LS budget (issue #53)', async () => {
        const graph = createGraph(`
import com.example.external.*;
public interface RootMapper extends ExternalMapper {}
`);
        const dependencies = createDependencies(graph, {
            resolveFullyQualifiedType: () => new Promise(() => { /* simulate hanging Tier-4 LS */ }),
            isJavaLSReady: async () => true,
            executeDefinitionProvider: async () => undefined
        });

        const startedAt = Date.now();
        const location = await new JavaMethodHierarchyResolver(
            dependencies,
            { javaLsBudgetMs: 15 }
        ).findMethod(graph.root, 'RootMapper', 'selectById');

        assert.strictEqual(location, null);
        assert.ok(Date.now() - startedAt < 1000, 'resolveFullyQualifiedType should be bounded by javaLsBudgetMs');
    });

    it('resolves direct and inherited methods when root interface name differs from file stem (issue #53)', async () => {
        const root = javaUri('DifferentFileName');
        const graph: TestGraph = {
            root,
            documents: new Map([[root.toString(), `
package com.example;
interface ActualMapper extends ParentMapper {
    Object ownMethod(Long id);
}
`]]),
            classFiles: new Map()
        };
        const parent = addWorkspaceInterface(graph, 'ParentMapper', `
public interface ParentMapper {
    Object inheritedMethod(Long id);
}
`);

        const resolver = new JavaMethodHierarchyResolver(createDependencies(graph));

        const ownLoc = await resolver.findMethod(root, 'DifferentFileName', 'ownMethod');
        assert.ok(ownLoc);
        assert.strictEqual(ownLoc.uri.toString(), root.toString());
        assert.strictEqual(selectedText(ownLoc, graph), 'ownMethod');

        const inheritedLoc = await resolver.findMethod(root, 'DifferentFileName', 'inheritedMethod');
        assert.ok(inheritedLoc);
        assert.strictEqual(inheritedLoc.uri.toString(), parent.toString());
        assert.strictEqual(selectedText(inheritedLoc, graph), 'inheritedMethod');
    });

    it('prefers the interface matching the file stem when multiple top-level interfaces exist', async () => {
        const root = javaUri('PrimaryMapper');
        const graph: TestGraph = {
            root,
            documents: new Map([[root.toString(), `
interface HelperInterface {
    Object shared();
}
public interface PrimaryMapper {
    Object targetMethod();
}
`]]),
            classFiles: new Map()
        };

        const resolver = new JavaMethodHierarchyResolver(createDependencies(graph));
        const targetLoc = await resolver.findMethod(root, 'PrimaryMapper', 'targetMethod');
        assert.ok(targetLoc);
        assert.strictEqual(selectedText(targetLoc, graph), 'targetMethod');

        const helperLoc = await resolver.findMethod(root, 'PrimaryMapper', 'shared');
        assert.strictEqual(helperLoc, null);
    });
});

describe('Java method definition normalization', () => {
    it('normalizes links and accepts only file Java or jdt URIs', () => {
        const javaLocation = new vscode.Location(
            javaUri('Mapper'),
            new vscode.Position(0, 0)
        );
        const jdt = virtualUri('BaseMapper');
        const locations = [
            ...normalizeDefinitionLocations([javaLocation]),
            ...normalizeDefinitionLocations([{
                targetUri: jdt,
                targetRange: new vscode.Range(0, 0, 1, 0),
                targetSelectionRange: new vscode.Range(0, 17, 0, 27)
            }])
        ];

        assert.strictEqual(locations.length, 2);
        assert.strictEqual(isJavaSourceUri(javaLocation.uri), true);
        assert.strictEqual(isJavaSourceUri(jdt), true);
        assert.strictEqual(isJavaSourceUri(vscode.Uri.file('/workspace/Mapper.xml')), false);
    });
});
