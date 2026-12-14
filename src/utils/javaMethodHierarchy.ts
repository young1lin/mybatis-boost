/**
 * Resolves mapper methods across Java interface inheritance.
 *
 * Workspace parents are traversed from source. Java LS is used only when a
 * parent source file cannot be found in the workspace, allowing dependency
 * documents such as MyBatis-Plus BaseMapper to resolve through jdt:// URIs.
 */
import * as path from 'path';
import * as vscode from 'vscode';
import { extractJavaInterfaceDescriptionFromContent } from '../navigator/parsers/javaParser';
import { JavaInterfaceParent } from '../types';
import { isJavaLSReady } from './javaLSHelper';
import { resolveFullyQualifiedType } from './javaTypeResolver';
import { findJavaClassFile } from './navigationUtils';

const DEFAULT_MAX_DEPTH = 10;
const DEFAULT_LS_BUDGET_MS = 5000;

interface SourceDocument {
    uri: vscode.Uri;
    getText(): string;
}

export interface JavaMethodHierarchyDependencies {
    openDocument(uri: vscode.Uri): Promise<SourceDocument>;
    resolveFullyQualifiedType(javaPath: string, typeName: string): Promise<string | null>;
    findJavaClassFile(className: string): Promise<vscode.Uri | null>;
    isJavaLSReady(): Promise<boolean>;
    executeDefinitionProvider(
        uri: vscode.Uri,
        position: vscode.Position
    ): Promise<vscode.Definition | vscode.LocationLink[] | undefined>;
}

export interface JavaMethodHierarchyOptions {
    maxDepth?: number;
    javaLsBudgetMs?: number;
}

interface QueueEntry {
    uri: vscode.Uri;
    interfaceName: string;
    depth: number;
}

interface JavaLsState {
    deadline: number | null;
    readiness: boolean | null;
}

const defaultDependencies: JavaMethodHierarchyDependencies = {
    openDocument: uri => Promise.resolve(vscode.workspace.openTextDocument(uri)),
    resolveFullyQualifiedType,
    findJavaClassFile,
    isJavaLSReady,
    executeDefinitionProvider: (uri, position) => Promise.resolve(
        vscode.commands.executeCommand<vscode.Definition | vscode.LocationLink[]>(
            'vscode.executeDefinitionProvider',
            uri,
            position
        )
    )
};

/**
 * Find a method declared directly on a mapper or its nearest parent interface.
 */
export class JavaMethodHierarchyResolver {
    private readonly maxDepth: number;
    private readonly javaLsBudgetMs: number;

    constructor(
        private readonly dependencies: JavaMethodHierarchyDependencies = defaultDependencies,
        options: JavaMethodHierarchyOptions = {}
    ) {
        this.maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
        this.javaLsBudgetMs = options.javaLsBudgetMs ?? DEFAULT_LS_BUDGET_MS;
    }

    async findMethod(
        rootUri: vscode.Uri,
        rootInterfaceName: string,
        methodName: string,
        token?: vscode.CancellationToken
    ): Promise<vscode.Location | null> {
        const queue: QueueEntry[] = [{
            uri: rootUri,
            interfaceName: rootInterfaceName,
            depth: 0
        }];
        const visited = new Set<string>();
        const javaLsState: JavaLsState = { deadline: null, readiness: null };

        while (queue.length > 0) {
            if (token?.isCancellationRequested) {
                return null;
            }

            const current = queue.shift()!;
            if (current.depth > this.maxDepth) {
                continue;
            }

            const visitKey = `${current.uri.toString()}#${current.interfaceName}`;
            if (visited.has(visitKey)) {
                continue;
            }
            visited.add(visitKey);

            let document: SourceDocument;
            try {
                document = await this.dependencies.openDocument(current.uri);
            } catch (error) {
                console.warn(`[javaMethodHierarchy] Could not open ${current.uri.toString()}:`, error);
                continue;
            }

            const text = document.getText();
            let description = await extractJavaInterfaceDescriptionFromContent(
                text,
                current.interfaceName
            );
            if (!description && current.depth === 0) {
                // Non-public top-level interfaces may legally differ from the file stem
                description = await extractJavaInterfaceDescriptionFromContent(text);
                if (description) {
                    visited.add(`${current.uri.toString()}#${description.name}`);
                }
            }
            if (!description) {
                continue;
            }

            const method = description.methods.find(candidate => candidate.name === methodName);
            if (method) {
                return new vscode.Location(
                    current.uri,
                    new vscode.Range(
                        new vscode.Position(method.line, method.startColumn),
                        new vscode.Position(method.line, method.endColumn)
                    )
                );
            }

            if (current.depth === this.maxDepth) {
                continue;
            }

            for (const parent of description.parents) {
                if (token?.isCancellationRequested) {
                    return null;
                }
                const resolved = await this.resolveParent(
                    document,
                    parent,
                    current.depth + 1,
                    javaLsState,
                    token
                );
                if (resolved) {
                    queue.push(resolved);
                }
            }
        }

        return null;
    }

    private async resolveParent(
        document: SourceDocument,
        parent: JavaInterfaceParent,
        depth: number,
        javaLsState: JavaLsState,
        token?: vscode.CancellationToken
    ): Promise<QueueEntry | null> {
        if (document.uri.scheme === 'file') {
            if (javaLsState.deadline === null) {
                javaLsState.deadline = Date.now() + this.javaLsBudgetMs;
            }
            try {
                const fullyQualifiedName = await this.withJavaLsBudget(
                    this.dependencies.resolveFullyQualifiedType(
                        document.uri.fsPath,
                        parent.name
                    ),
                    javaLsState.deadline
                );
                if (token?.isCancellationRequested) {
                    return null;
                }
                if (fullyQualifiedName) {
                    const workspaceFile = await this.dependencies.findJavaClassFile(fullyQualifiedName);
                    if (workspaceFile) {
                        return {
                            uri: workspaceFile,
                            interfaceName: simpleName(fullyQualifiedName),
                            depth
                        };
                    }
                }
            } catch (error) {
                console.warn(`[javaMethodHierarchy] Workspace parent resolution failed for ${parent.name}:`, error);
            }
        }

        const externalUri = await this.resolveParentViaJavaLs(
            document.uri,
            parent,
            javaLsState,
            token
        );
        return externalUri
            ? { uri: externalUri, interfaceName: simpleName(parent.name), depth }
            : null;
    }

    private async resolveParentViaJavaLs(
        sourceUri: vscode.Uri,
        parent: JavaInterfaceParent,
        state: JavaLsState,
        token?: vscode.CancellationToken
    ): Promise<vscode.Uri | null> {
        if (token?.isCancellationRequested) {
            return null;
        }
        if (state.deadline === null) {
            state.deadline = Date.now() + this.javaLsBudgetMs;
        }

        try {
            if (state.readiness === null) {
                const ready = await this.withJavaLsBudget(
                    this.dependencies.isJavaLSReady(),
                    state.deadline
                );
                state.readiness = ready === true;
                if (!state.readiness) {
                    console.warn(
                        `[javaMethodHierarchy] Java LS unavailable or timed out while resolving ${parent.name}`
                    );
                }
            }
            if (!state.readiness || token?.isCancellationRequested) {
                return null;
            }

            const definitions = await this.withJavaLsBudget(
                this.dependencies.executeDefinitionProvider(
                    sourceUri,
                    new vscode.Position(parent.line, parent.startColumn)
                ),
                state.deadline
            );
            if (!definitions || token?.isCancellationRequested) {
                if (!token?.isCancellationRequested) {
                    console.warn(
                        `[javaMethodHierarchy] Java LS returned no definition or timed out for ${parent.name}`
                    );
                }
                return null;
            }

            const locations = normalizeDefinitionLocations(definitions);
            const javaLocation = locations.find(location => isJavaSourceUri(location.uri));
            if (!javaLocation) {
                console.warn(
                    `[javaMethodHierarchy] Java LS returned no Java source target for ${parent.name}`
                );
            }
            return javaLocation?.uri || null;
        } catch (error) {
            console.warn(`[javaMethodHierarchy] Java LS failed to resolve ${parent.name}:`, error);
            return null;
        }
    }

    private async withJavaLsBudget<T>(promise: Promise<T>, deadline: number): Promise<T | null> {
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
            return null;
        }

        let timer: NodeJS.Timeout | undefined;
        try {
            return await Promise.race([
                promise,
                new Promise<null>(resolve => {
                    timer = setTimeout(() => resolve(null), remaining);
                })
            ]);
        } finally {
            if (timer) {
                clearTimeout(timer);
            }
        }
    }
}

/**
 * Production entry point used by XmlToJavaDefinitionProvider.
 */
export async function findJavaMethodDefinition(
    javaPath: string,
    methodName: string,
    token?: vscode.CancellationToken
): Promise<vscode.Location | null> {
    const interfaceName = path.basename(javaPath, path.extname(javaPath));
    return new JavaMethodHierarchyResolver().findMethod(
        vscode.Uri.file(javaPath),
        interfaceName,
        methodName,
        token
    );
}

export function normalizeDefinitionLocations(
    definition: vscode.Definition | vscode.LocationLink[]
): vscode.Location[] {
    const entries = Array.isArray(definition) ? definition : [definition];
    const locations: vscode.Location[] = [];

    for (const entry of entries) {
        if ('targetUri' in entry) {
            locations.push(new vscode.Location(
                entry.targetUri,
                entry.targetSelectionRange || entry.targetRange
            ));
        } else if ('uri' in entry && 'range' in entry) {
            locations.push(entry);
        }
    }

    return locations;
}

export function isJavaSourceUri(uri: vscode.Uri): boolean {
    if (uri.scheme === 'jdt') {
        return true;
    }
    if (uri.scheme !== 'file') {
        return false;
    }
    return uri.fsPath.toLowerCase().endsWith('.java');
}

function simpleName(typeName: string): string {
    const withoutGenerics = typeName.substring(0, typeName.indexOf('<') >= 0
        ? typeName.indexOf('<')
        : typeName.length);
    return withoutGenerics.substring(withoutGenerics.lastIndexOf('.') + 1);
}
