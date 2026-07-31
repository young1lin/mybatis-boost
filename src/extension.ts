/**
 * MyBatis Boost Extension
 * Provides bidirectional navigation between MyBatis mapper interfaces and XML files
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import {
    FileMapper,
    JavaToXmlDefinitionProvider,
    JavaToXmlCodeLensProvider,
    XmlToJavaDefinitionProvider,
    JavaClassDefinitionProvider,
    XmlSqlFragmentDefinitionProvider,
    XmlResultMapPropertyDefinitionProvider,
    XmlResultMapDefinitionProvider,
    XmlParameterDefinitionProvider,
    ParameterValidator
} from './navigator';
import { XmlSqlHoverProvider, JavaSqlHoverProvider } from './hover';
import { MybatisBindingDecorator, DynamicSqlHighlighter } from './decorator';
import { findProjectFileInParents } from './utils/projectDetector';
import { WORKSPACE_EXCLUDE_PATTERN } from './utils/fileUtils';
import { GeneratorViewProvider } from './webview/GeneratorViewProvider';
import { MybatisLogViewProvider } from './webview/MybatisLogViewProvider';
import { MCPManager } from './mcp/MCPManager';
import { ConsoleInterceptor } from './console';
import { MybatisXmlFormattingProvider } from './formatter';
import { ActivationLogger } from './utils/activationLogger';

let fileMapper: FileMapper;
let bindingDecorator: MybatisBindingDecorator;
let dynamicSqlHighlighter: DynamicSqlHighlighter;
let parameterValidator: ParameterValidator;
let mcpManager: MCPManager;
let consoleInterceptor: ConsoleInterceptor;
let logViewProvider: MybatisLogViewProvider;

// Navigation providers (disposable based on configuration)
let javaToXmlDefinitionProvider: vscode.Disposable | undefined;
let javaToXmlCodeLensProvider: vscode.Disposable | undefined;

// XML formatting provider (disposable based on configuration)
let xmlFormattingProvider: vscode.Disposable | undefined;

export async function activate(context: vscode.ExtensionContext) {
    const activationOutput = vscode.window.createOutputChannel('MyBatis Boost');
    context.subscriptions.push(activationOutput);
    const activationLog = new ActivationLogger(activationOutput);
    const extensionVersion = String(context.extension.packageJSON.version || 'unknown');
    const workspaceFolderCount = vscode.workspace.workspaceFolders?.length ?? 0;

    activationLog.info('BUILD v0.3.19-activation-diagnostic.1');
    activationLog.info(
        `RUNTIME extension=${extensionVersion} vscode=${vscode.version} ` +
        `platform=${process.platform}/${process.arch} workspaceFolders=${workspaceFolderCount}`
    );

    console.log(`[MyBatis Boost] ${vscode.l10n.t('extension.activating')}`);
    const activationStart = Date.now();

    // Register WebView Provider for generator (always available)
    await activationLog.runStage('Generator WebView provider registration', () => {
        const generatorProvider = new GeneratorViewProvider(context.extensionUri, context);
        context.subscriptions.push(
            vscode.window.registerWebviewViewProvider(
                GeneratorViewProvider.viewType,
                generatorProvider
            )
        );
    });
    console.log('[MyBatis Boost] Generator WebView Provider registered');

    // Register WebView Provider for SQL log panel (always available)
    await activationLog.runStage('SQL log WebView provider registration', () => {
        logViewProvider = new MybatisLogViewProvider(context.extensionUri);
        context.subscriptions.push(
            vscode.window.registerWebviewViewProvider(
                MybatisLogViewProvider.viewType,
                logViewProvider
            )
        );
    });
    console.log('[MyBatis Boost] Log WebView Provider registered');

    // Initialize MCP Manager for AI-powered code generation
    mcpManager = await activationLog.runStage(
        'MCP manager construction',
        () => new MCPManager(context)
    );
    try {
        await activationLog.runStage('MCP manager registration', async () => {
            await mcpManager.register();
            const status = mcpManager.getStatus();
            console.log(`[MyBatis Boost] MCP Manager initialized (IDE: ${status.isCursor ? 'Cursor' : 'VS Code'}, Enabled: ${status.enabled})`);
        }, { revealOnFailure: false });
    } catch (error) {
        activationLog.continuingAfterNonFatalFailure('MCP manager registration');
        console.warn('[MyBatis Boost] Failed to register MCP:', error);
        // Non-critical error - extension can still function without MCP
    }

    // Register commands first (always available)
    await activationLog.runStage('Command registration', () => registerCommands(context));

    // Initialize console interceptor for SQL logging (always available)
    await activationLog.runStage('Console interceptor activation', () => {
        consoleInterceptor = new ConsoleInterceptor();
        consoleInterceptor.setLogViewProvider(logViewProvider);
        consoleInterceptor.activate(context);
    });
    console.log('[MyBatis Boost] Console interceptor initialized');

    // Quick check if this is a Java project
    const isJava = await activationLog.runStage('Java project detection', () => isJavaProject());
    if (!isJava) {
        activationLog.info('STOP workspace is not a Java project');
        console.log(`[MyBatis Boost] ${vscode.l10n.t('extension.notJavaProject')}`);
        return;
    }

    console.log(`[MyBatis Boost] ${vscode.l10n.t('extension.javaProjectDetected')}`);

    // Get configuration
    const config = await activationLog.runStage(
        'Configuration read',
        () => vscode.workspace.getConfiguration('mybatis-boost')
    );
    const cacheSize = config.get<number>('cacheSize', 1000);

    // Initialize file mapper
    fileMapper = await activationLog.runStage(
        'FileMapper construction',
        () => new FileMapper(context, cacheSize)
    );
    await activationLog.runStage('FileMapper.initialize', () => fileMapper.initialize());

    // Register XML-related definition providers (always enabled)
    await activationLog.runStage(
        'XML definition provider registration',
        () => registerXmlDefinitionProviders(context)
    );

    // Register Hover providers for SQL composition (always enabled)
    await activationLog.runStage(
        'Hover provider registration',
        () => registerHoverProviders(context)
    );

    // Register XML formatting provider based on configuration (triggered by Alt+Shift+F)
    const formatterEnabled = config.get<boolean>('formatter.enabled', true);
    if (formatterEnabled) {
        await activationLog.runStage(
            'XML formatting provider registration',
            () => registerXmlFormattingProvider(context)
        );
    } else {
        activationLog.info('SKIP XML formatting provider disabled by configuration');
    }

    // Register Java-to-XML navigation providers based on configuration
    const useDefinitionProvider = config.get<boolean>('useDefinitionProvider', false);
    await activationLog.runStage(
        'Java-to-XML navigation provider registration',
        () => registerJavaToXmlNavigationProvider(context, useDefinitionProvider)
    );

    const mode = useDefinitionProvider ? vscode.l10n.t('mode.definitionProvider') : vscode.l10n.t('mode.codeLens');
    console.log(`[MyBatis Boost] ${vscode.l10n.t('extension.navigationMode', mode)}`);

    // Initialize parameter validator
    parameterValidator = await activationLog.runStage(
        'ParameterValidator construction',
        () => new ParameterValidator(context, fileMapper)
    );
    console.log(`[MyBatis Boost] ${vscode.l10n.t('extension.parameterValidatorInitialized')}`);

    // Initialize binding decorator if enabled
    const showBindingIcons = config.get<boolean>('showBindingIcons', true);
    if (showBindingIcons) {
        bindingDecorator = await activationLog.runStage(
            'Binding decorator construction',
            () => new MybatisBindingDecorator(context, fileMapper)
        );
        console.log(`[MyBatis Boost] ${vscode.l10n.t('extension.bindingDecoratorInitialized')}`);
    } else {
        activationLog.info('SKIP binding decorator disabled by configuration');
        console.log(`[MyBatis Boost] ${vscode.l10n.t('extension.bindingDecoratorDisabled')}`);
    }

    // Initialize dynamic SQL highlighter if enabled
    const highlightDynamicSql = config.get<boolean>('highlightDynamicSql', true);
    if (highlightDynamicSql) {
        dynamicSqlHighlighter = await activationLog.runStage(
            'Dynamic SQL highlighter construction',
            () => {
                const highlighter = new DynamicSqlHighlighter();
                context.subscriptions.push(highlighter);
                return highlighter;
            }
        );
        console.log('[MyBatis Boost] Dynamic SQL highlighter initialized');
    } else {
        activationLog.info('SKIP dynamic SQL highlighter disabled by configuration');
        console.log('[MyBatis Boost] Dynamic SQL highlighter disabled');
    }

    // Listen for configuration changes
    await activationLog.runStage('Configuration listener registration', () => {
        context.subscriptions.push(
            vscode.workspace.onDidChangeConfiguration(async (e) => {
            if (e.affectsConfiguration('mybatis-boost.useDefinitionProvider')) {
                const newUseDefinitionProvider = vscode.workspace
                    .getConfiguration('mybatis-boost')
                    .get<boolean>('useDefinitionProvider', false);

                console.log(`[MyBatis Boost] ${vscode.l10n.t('extension.configChanged', String(newUseDefinitionProvider))}`);

                // Unregister old provider
                unregisterJavaToXmlNavigationProvider();

                // Register new provider
                registerJavaToXmlNavigationProvider(context, newUseDefinitionProvider);

                const newMode = newUseDefinitionProvider ? vscode.l10n.t('mode.definitionProvider') : vscode.l10n.t('mode.codeLens');
                vscode.window.showInformationMessage(
                    vscode.l10n.t('extension.switchedMode', newMode)
                );
            }

            // Handle MCP configuration changes
            if (e.affectsConfiguration('mybatis-boost.mcp.enable')) {
                const mcpEnabled = vscode.workspace
                    .getConfiguration('mybatis-boost')
                    .get<boolean>('mcp.enable', true);

                console.log(`[MyBatis Boost] MCP enable configuration changed: ${mcpEnabled}`);

                if (mcpEnabled) {
                    // Enable MCP
                    try {
                        await mcpManager.register();
                        vscode.window.showInformationMessage('MyBatis Boost MCP enabled');
                    } catch (error) {
                        console.error('[MyBatis Boost] Failed to enable MCP:', error);
                        vscode.window.showErrorMessage('Failed to enable MyBatis Boost MCP');
                    }
                } else {
                    // Disable MCP
                    try {
                        await mcpManager.unregister();
                        vscode.window.showInformationMessage('MyBatis Boost MCP disabled');
                    } catch (error) {
                        console.error('[MyBatis Boost] Failed to disable MCP:', error);
                    }
                }
            }

            // Handle dynamic SQL highlighting configuration changes
            if (e.affectsConfiguration('mybatis-boost.highlightDynamicSql')) {
                const enabled = vscode.workspace
                    .getConfiguration('mybatis-boost')
                    .get<boolean>('highlightDynamicSql', true);

                console.log(`[MyBatis Boost] Dynamic SQL highlighting configuration changed: ${enabled}`);

                if (enabled) {
                    // Enable highlighter
                    if (!dynamicSqlHighlighter) {
                        dynamicSqlHighlighter = new DynamicSqlHighlighter();
                        context.subscriptions.push(dynamicSqlHighlighter);
                        console.log('[MyBatis Boost] Dynamic SQL highlighter enabled');
                    }
                } else {
                    // Disable highlighter
                    if (dynamicSqlHighlighter) {
                        dynamicSqlHighlighter.dispose();
                        dynamicSqlHighlighter = undefined as any;
                        console.log('[MyBatis Boost] Dynamic SQL highlighter disabled');
                    }
                }
            }

            // Handle XML formatter configuration changes
            if (e.affectsConfiguration('mybatis-boost.formatter.enabled')) {
                const newFormatterEnabled = vscode.workspace
                    .getConfiguration('mybatis-boost')
                    .get<boolean>('formatter.enabled', true);

                console.log(`[MyBatis Boost] XML formatter enabled configuration changed: ${newFormatterEnabled}`);

                if (newFormatterEnabled) {
                    // Enable formatter
                    if (!xmlFormattingProvider) {
                        registerXmlFormattingProvider(context);
                        vscode.window.showInformationMessage('MyBatis XML formatter enabled');
                    }
                } else {
                    // Disable formatter
                    unregisterXmlFormattingProvider();
                    vscode.window.showInformationMessage('MyBatis XML formatter disabled');
                }
            }
            })
        );
    });

    // Register dispose handler
    await activationLog.runStage('Dispose handler registration', () => {
        context.subscriptions.push({
            dispose: () => {
                if (fileMapper) {
                    fileMapper.dispose();
                }
                if (bindingDecorator) {
                    bindingDecorator.dispose();
                }
                if (parameterValidator) {
                    parameterValidator.dispose();
                }
                if (mcpManager) {
                    mcpManager.dispose();
                }
                if (consoleInterceptor) {
                    consoleInterceptor.dispose();
                }
                unregisterJavaToXmlNavigationProvider();
                unregisterXmlFormattingProvider();
            }
        });
    });

    const activationTime = Date.now() - activationStart;
    activationLog.info(`COMPLETE activate (${activationTime} ms)`);
    console.log(`[MyBatis Boost] ${vscode.l10n.t('extension.activated', String(activationTime))}`);
}

/**
 * Check if workspace contains a Java project.
 * Uses a two-phase strategy to handle both standard and nested project structures:
 * 1. Walk up directory tree to find project files (supports nested modules)
 * 2. Fall back to checking for .java files if no project files found
 *
 * This approach is similar to Red Hat JLS and supports multi-module Maven/Gradle projects
 * where the workspace folder might be opened at a nested path (e.g., ./src/test/fixtures/java-project/integration-test/src/main)
 */
async function isJavaProject(): Promise<boolean> {
    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (!workspaceFolders) {
        return false;
    }

    // Strategy 1: Walk up directory tree to find project indicator files
    // This handles cases where workspace is opened at a nested path
    for (const folder of workspaceFolders) {
        const folderPath = folder.uri.fsPath;
        const projectFile = findProjectFileInParents(folderPath);

        if (projectFile) {
            console.log(`[MyBatis Boost] Found project file: ${projectFile}`);
            return true;
        }
    }

    // Strategy 2: Fall back to checking for Java files (lenient detection)
    // This ensures the extension activates in Java projects even without build files
    console.log('[MyBatis Boost] No project files found, checking for Java files...');
    const javaFiles = await vscode.workspace.findFiles(
        '**/*.java',
        WORKSPACE_EXCLUDE_PATTERN,
        1  // Only need to find 1 file to confirm it's a Java project
    );

    if (javaFiles.length > 0) {
        console.log('[MyBatis Boost] Found Java files, treating as Java project');
        return true;
    }

    return false;
}

/**
 * Register all commands
 */
function registerCommands(context: vscode.ExtensionContext) {
    // Clear cache command
    context.subscriptions.push(
        vscode.commands.registerCommand('mybatis-boost.clearCache', async () => {
            if (!fileMapper) {
                vscode.window.showWarningMessage(vscode.l10n.t('command.notActive'));
                return;
            }
            fileMapper.clearCache();
            await fileMapper.initialize();
            if (bindingDecorator) {
                bindingDecorator.refresh();
            }
            vscode.window.showInformationMessage(vscode.l10n.t('command.cacheCleared'));
        })
    );

    // Refresh mappings command
    context.subscriptions.push(
        vscode.commands.registerCommand('mybatis-boost.refreshMappings', async () => {
            if (!fileMapper) {
                vscode.window.showWarningMessage(vscode.l10n.t('command.notActive'));
                return;
            }
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: vscode.l10n.t('command.refreshingMappings'),
                cancellable: false
            }, async () => {
                fileMapper.clearCache();
                await fileMapper.initialize();
                if (bindingDecorator) {
                    bindingDecorator.refresh();
                }
            });
            vscode.window.showInformationMessage(vscode.l10n.t('command.mappingsRefreshed'));
        })
    );

    // Jump to XML command (used by CodeLens and manual invocation)
    // Automatically detects whether to jump to mapper namespace or statement based on cursor position
    context.subscriptions.push(
        vscode.commands.registerCommand('mybatis-boost.jumpToXml', async (javaUri?: vscode.Uri, xmlPath?: string, methodName?: string) => {
            // If called without arguments (manual invocation), detect cursor position
            if (!javaUri || !xmlPath) {
                const editor = vscode.window.activeTextEditor;
                if (!editor) {
                    vscode.window.showWarningMessage(vscode.l10n.t('command.noActiveEditor'));
                    return;
                }

                if (!fileMapper) {
                    vscode.window.showWarningMessage(vscode.l10n.t('command.notActive'));
                    return;
                }

                const document = editor.document;
                const position = editor.selection.active;

                // Get the word at cursor position
                const wordRange = document.getWordRangeAtPosition(position);
                if (!wordRange) {
                    vscode.window.showWarningMessage(vscode.l10n.t('command.noWordAtCursor'));
                    return;
                }

                const word = document.getText(wordRange);
                const line = document.lineAt(position.line).text;

                // Get corresponding XML file
                const javaPath = document.uri.fsPath;
                const detectedXmlPath = await fileMapper.getXmlPath(javaPath);

                if (!detectedXmlPath) {
                    vscode.window.showWarningMessage(vscode.l10n.t('command.noXmlFound'));
                    return;
                }

                // Set the detected values
                javaUri = document.uri;
                xmlPath = detectedXmlPath;

                // Check if this is an interface declaration
                const interfacePattern = /(?:public\s+)?interface\s+\w+/;
                if (interfacePattern.test(line) && line.includes(word)) {
                    // Jump to mapper namespace (no methodName)
                    methodName = undefined;
                } else {
                    // Check if this looks like a method declaration
                    const currentLineHasMethodName = /\w+\s+\w+\s*\(/.test(line);
                    const wordFollowedByParen = line.includes(`${word}(`);

                    if (currentLineHasMethodName || wordFollowedByParen) {
                        // Verify this is actually a method by checking if it has a closing ';' within next few lines
                        let hasMethodEnd = line.includes(';') || line.includes(')');

                        if (!hasMethodEnd) {
                            // Look ahead up to 10 lines
                            const text = document.getText();
                            const lines = text.split('\n');
                            for (let i = position.line + 1; i < Math.min(position.line + 10, lines.length); i++) {
                                if (lines[i].includes(';') || lines[i].includes('}')) {
                                    hasMethodEnd = true;
                                    break;
                                }
                            }
                        }

                        if (hasMethodEnd) {
                            // Jump to XML statement
                            methodName = word;
                        } else {
                            vscode.window.showWarningMessage(vscode.l10n.t('command.notOnMethodOrInterface'));
                            return;
                        }
                    } else {
                        vscode.window.showWarningMessage(vscode.l10n.t('command.notOnMethodOrInterface'));
                        return;
                    }
                }
            }

            const { findXmlMapperPosition, findXmlStatementPosition } = await import('./navigator/parsers/xmlParser.js');

            // If methodName is provided, jump to statement; otherwise jump to mapper
            if (methodName) {
                // Jump to XML statement
                const statementPosition = await findXmlStatementPosition(xmlPath, methodName);

                if (statementPosition) {
                    const xmlUri = vscode.Uri.file(xmlPath);
                    const position = new vscode.Position(statementPosition.line, statementPosition.startColumn);
                    await vscode.window.showTextDocument(xmlUri, { selection: new vscode.Range(position, position) });
                } else {
                    vscode.window.showWarningMessage(vscode.l10n.t('command.statementNotFound', methodName));
                }
            } else {
                // Jump to XML mapper namespace
                const position = await findXmlMapperPosition(xmlPath);

                if (position) {
                    const xmlUri = vscode.Uri.file(xmlPath);
                    const vscodePosition = new vscode.Position(position.line, position.column);
                    await vscode.window.showTextDocument(xmlUri, { selection: new vscode.Range(vscodePosition, vscodePosition) });
                } else {
                    // Fallback: open at first line
                    const xmlUri = vscode.Uri.file(xmlPath);
                    await vscode.window.showTextDocument(xmlUri);
                }
            }
        })
    );

    console.log(`[MyBatis Boost] ${vscode.l10n.t('extension.commandsRegistered')}`);
}

export function deactivate() {
    console.log(`[MyBatis Boost] ${vscode.l10n.t('extension.deactivating')}`);

    if (fileMapper) {
        fileMapper.dispose();
    }
    if (bindingDecorator) {
        bindingDecorator.dispose();
    }
    if (parameterValidator) {
        parameterValidator.dispose();
    }
    if (mcpManager) {
        mcpManager.dispose();
    }
    if (consoleInterceptor) {
        consoleInterceptor.dispose();
    }
    unregisterJavaToXmlNavigationProvider();
    unregisterXmlFormattingProvider();
}

/**
 * Register XML-related definition providers (always enabled)
 */
function registerXmlDefinitionProviders(context: vscode.ExtensionContext) {
    context.subscriptions.push(
        // XML statement -> Java method navigation
        vscode.languages.registerDefinitionProvider(
            { language: 'xml', pattern: '**/*.xml' },
            new XmlToJavaDefinitionProvider(fileMapper)
        ),

        // Java class reference navigation in XML
        vscode.languages.registerDefinitionProvider(
            { language: 'xml', pattern: '**/*.xml' },
            new JavaClassDefinitionProvider()
        ),

        // SQL fragment reference navigation within XML
        vscode.languages.registerDefinitionProvider(
            { language: 'xml', pattern: '**/*.xml' },
            new XmlSqlFragmentDefinitionProvider()
        ),

        // ResultMap property -> Java field navigation
        vscode.languages.registerDefinitionProvider(
            { language: 'xml', pattern: '**/*.xml' },
            new XmlResultMapPropertyDefinitionProvider()
        ),

        // ResultMap reference navigation within XML
        vscode.languages.registerDefinitionProvider(
            { language: 'xml', pattern: '**/*.xml' },
            new XmlResultMapDefinitionProvider()
        ),

        // Parameter reference navigation in XML to Java
        vscode.languages.registerDefinitionProvider(
            { language: 'xml', pattern: '**/*.xml' },
            new XmlParameterDefinitionProvider(fileMapper)
        )
    );

    console.log(`[MyBatis Boost] ${vscode.l10n.t('extension.xmlDefinitionProvidersRegistered')}`);
}

/**
 * Register Hover providers for SQL composition (always enabled)
 */
function registerHoverProviders(context: vscode.ExtensionContext) {
    context.subscriptions.push(
        // XML SQL hover provider - shows composed SQL when hovering over statement ids
        vscode.languages.registerHoverProvider(
            { language: 'xml', pattern: '**/*.xml' },
            new XmlSqlHoverProvider()
        ),

        // Java SQL hover provider - shows composed SQL when hovering over mapper methods
        vscode.languages.registerHoverProvider(
            { language: 'java', pattern: '**/*.java' },
            new JavaSqlHoverProvider(fileMapper)
        )
    );

    console.log('[MyBatis Boost] Hover providers registered');
}

/**
 * Register XML formatting provider for MyBatis mapper files
 * Triggered by Alt+Shift+F (or Cmd+Shift+F on Mac)
 */
function registerXmlFormattingProvider(context: vscode.ExtensionContext) {
    xmlFormattingProvider = vscode.languages.registerDocumentFormattingEditProvider(
        { language: 'xml', pattern: '**/*.xml' },
        new MybatisXmlFormattingProvider()
    );
    context.subscriptions.push(xmlFormattingProvider);

    console.log('[MyBatis Boost] XML formatting provider registered');
}

/**
 * Unregister XML formatting provider
 */
function unregisterXmlFormattingProvider() {
    if (xmlFormattingProvider) {
        xmlFormattingProvider.dispose();
        xmlFormattingProvider = undefined;
        console.log('[MyBatis Boost] XML formatting provider unregistered');
    }
}

/**
 * Register Java-to-XML navigation provider based on configuration
 * @param context Extension context
 * @param useDefinitionProvider Whether to use DefinitionProvider (true) or CodeLens (false)
 */
function registerJavaToXmlNavigationProvider(context: vscode.ExtensionContext, useDefinitionProvider: boolean) {
    if (useDefinitionProvider) {
        // Use DefinitionProvider mode (F12 jumps to XML)
        javaToXmlDefinitionProvider = vscode.languages.registerDefinitionProvider(
            { language: 'java', pattern: '**/*.java' },
            new JavaToXmlDefinitionProvider(fileMapper)
        );
        context.subscriptions.push(javaToXmlDefinitionProvider);
        console.log(`[MyBatis Boost] ${vscode.l10n.t('extension.javaToXmlDefinitionProviderRegistered')}`);
    } else {
        // Use CodeLens mode (non-invasive, preserves native Java behavior)
        const codeLensProvider = new JavaToXmlCodeLensProvider(fileMapper);
        javaToXmlCodeLensProvider = vscode.languages.registerCodeLensProvider(
            { language: 'java', pattern: '**/*.java' },
            codeLensProvider
        );
        context.subscriptions.push(javaToXmlCodeLensProvider);
        console.log(`[MyBatis Boost] ${vscode.l10n.t('extension.javaToXmlCodeLensProviderRegistered')}`);
    }
}

/**
 * Unregister Java-to-XML navigation provider
 */
function unregisterJavaToXmlNavigationProvider() {
    if (javaToXmlDefinitionProvider) {
        javaToXmlDefinitionProvider.dispose();
        javaToXmlDefinitionProvider = undefined;
        console.log(`[MyBatis Boost] ${vscode.l10n.t('extension.javaToXmlDefinitionProviderUnregistered')}`);
    }
    if (javaToXmlCodeLensProvider) {
        javaToXmlCodeLensProvider.dispose();
        javaToXmlCodeLensProvider = undefined;
        console.log(`[MyBatis Boost] ${vscode.l10n.t('extension.javaToXmlCodeLensProviderUnregistered')}`);
    }
}
