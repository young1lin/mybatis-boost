/**
 * Java file parser
 *
 * Uses tree-sitter AST parsing when available, with regex fallback.
 */
import { JavaInterfaceDescription, JavaInterfaceParent, JavaMethod, MethodParameter } from '../../types';
import { readFirstLines, readFile } from '../../utils/fileUtils';
import { escapeRegex } from '../../utils/stringUtils';
import {
    extractMethodsFromAST,
    extractInterfaceDescriptionFromAST,
    extractParametersFromAST,
    extractNamespaceFromAST,
    isMyBatisMapperFromAST,
} from './javaTreeSitterParser';

/**
 * Extract namespace (package + interface name) from Java file
 * Only reads first N lines for performance
 */
export async function extractJavaNamespace(
    filePath: string,
    parseLines: number = 100
): Promise<string | null> {
    const content = await readFirstLines(filePath, parseLines);
    try {
        const namespace = await extractNamespaceFromAST(content);
        if (namespace) {
            return namespace;
        }
    } catch {
        // Fall through to regex fallback
    }
    return extractJavaNamespaceRegex(content);
}

/**
 * Check if a Java file is a MyBatis mapper interface
 */
export async function isMyBatisMapper(
    filePath: string,
    parseLines: number = 100
): Promise<boolean> {
    const content = await readFirstLines(filePath, parseLines);
    try {
        if (await isMyBatisMapperFromAST(content)) {
            return true;
        }
    } catch {
        // Fall through to regex fallback
    }
    return isMyBatisMapperRegex(content);
}

/**
 * Extract all methods from a Java mapper interface
 */
export async function extractJavaMethods(filePath: string): Promise<JavaMethod[]> {
    const content = await readFile(filePath);
    return extractJavaMethodsFromContent(content);
}

/**
 * Extract all methods from Java content string (for use with document.getText())
 */
export async function extractJavaMethodsFromContent(content: string): Promise<JavaMethod[]> {
    try {
        return await extractMethodsFromAST(content);
    } catch {
        return extractJavaMethodsRegex(content);
    }
}

/**
 * Extract direct methods and ordered parent references for one top-level
 * interface. Used by inherited mapper-method navigation.
 */
export async function extractJavaInterfaceDescription(
    filePath: string,
    interfaceName?: string
): Promise<JavaInterfaceDescription | null> {
    const content = await readFile(filePath);
    return extractJavaInterfaceDescriptionFromContent(content, interfaceName);
}

export async function extractJavaInterfaceDescriptionFromContent(
    content: string,
    interfaceName?: string
): Promise<JavaInterfaceDescription | null> {
    try {
        const description = await extractInterfaceDescriptionFromAST(content, interfaceName);
        if (description) {
            return description;
        }
    } catch {
        // Fall through to regex fallback
    }
    return extractJavaInterfaceDescriptionRegex(content, interfaceName);
}

/**
 * Find a specific method in Java file and return its line number
 */
export async function findJavaMethodLine(filePath: string, methodName: string): Promise<number | null> {
    console.log(`[javaParser] Looking for method: ${methodName} in ${filePath}`);
    const methods = await extractJavaMethods(filePath);
    console.log(`[javaParser] Available methods: ${methods.map(m => m.name).join(', ')}`);
    const method = methods.find(m => m.name === methodName);
    if (method) {
        console.log(`[javaParser] Found method ${methodName} at line ${method.line}`);
    } else {
        console.log(`[javaParser] Method ${methodName} NOT FOUND`);
    }
    return method ? method.line : null;
}

/**
 * Find a specific method in Java file and return its position (line and column range)
 */
export async function findJavaMethodPosition(
    filePath: string,
    methodName: string
): Promise<{ line: number; startColumn: number; endColumn: number } | null> {
    console.log(`[javaParser] Looking for method position: ${methodName} in ${filePath}`);
    const methods = await extractJavaMethods(filePath);
    console.log(`[javaParser] Available methods: ${methods.map(m => m.name).join(', ')}`);
    const method = methods.find(m => m.name === methodName);
    if (method) {
        console.log(`[javaParser] Found method ${methodName} at line ${method.line}, columns ${method.startColumn}-${method.endColumn}`);
        return { line: method.line, startColumn: method.startColumn, endColumn: method.endColumn };
    } else {
        console.log(`[javaParser] Method ${methodName} NOT FOUND`);
        return null;
    }
}

/**
 * Extract method parameters from a specific method in a Java mapper interface
 */
export async function extractMethodParameters(
    filePath: string,
    methodName: string
): Promise<MethodParameter[]> {
    const content = await readFile(filePath);
    try {
        return await extractParametersFromAST(content, methodName);
    } catch {
        return extractMethodParametersRegex(content, methodName);
    }
}

// ==================== Regex fallback implementations ====================

function findTopLevelInterfaceName(masked: string): string | null {
    const interfacePattern = /\binterface\s+([A-Za-z_$][\w$]*)/g;
    let match: RegExpExecArray | null;

    while ((match = interfacePattern.exec(masked)) !== null) {
        // Skip annotation type declarations (@interface Foo)
        const before = masked.substring(0, match.index).trimEnd();
        if (before.endsWith('@')) {
            continue;
        }
        if (braceDepthBefore(masked, match.index) === 0) {
            return match[1];
        }
    }

    return null;
}

function extractJavaNamespaceRegex(content: string): string | null {
    const masked = maskJavaCommentsAndStrings(content);
    const packageMatch = masked.match(/\bpackage\s+([\w.]+)\s*;/);
    if (!packageMatch) {
        return null;
    }
    const interfaceName = findTopLevelInterfaceName(masked);
    if (!interfaceName) {
        return null;
    }

    return `${packageMatch[1]}.${interfaceName}`;
}

function isMyBatisMapperRegex(content: string): boolean {
    const masked = maskJavaCommentsAndStrings(content);
    if (!findTopLevelInterfaceName(masked)) {
        return false;
    }
    const hasAnnotations = /@(?:Mapper|Select|Insert|Update|Delete)\b/.test(masked);
    const hasImports = /\bimport\s+org\.(?:apache\.ibatis|mybatis)\./.test(masked);
    return hasAnnotations || hasImports;
}

function extractJavaMethodsRegex(content: string): JavaMethod[] {
    const lines = content.split('\n');
    const methods: JavaMethod[] = [];

    let inInterface = false;
    let enteredInterfaceBody = false;
    let braceLevel = 0;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();

        // Match actual interface declarations, not "interface" in comments
        if (!trimmed.startsWith('*') && !trimmed.startsWith('//') && /interface\s+\w+/.test(line)) {
            inInterface = true;
        }

        braceLevel += (line.match(/{/g) || []).length;
        braceLevel -= (line.match(/}/g) || []).length;

        if (inInterface && braceLevel > 0) {
            enteredInterfaceBody = true;
        }

        if (braceLevel === 0 && enteredInterfaceBody) {
            break;
        }

        if (!inInterface || braceLevel !== 1) {
            continue;
        }

        if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
            continue;
        }

        // For lines starting with @, strip annotations to check for method signature underneath
        let lineForExtraction = trimmed;
        if (trimmed.startsWith('@')) {
            lineForExtraction = stripLeadingAnnotations(trimmed);
            if (!lineForExtraction) {
                continue; // Pure annotation line (e.g., @Mapper, @Select("..."), @Override)
            }
        }

        const methodName = extractMethodNameFromLine(lineForExtraction);

        if (methodName) {
            if (methodName !== 'interface' && methodName !== 'class' && methodName !== 'enum') {
                let methodComplete = trimmed.includes(';') || trimmed.includes(')');

                if (!methodComplete) {
                    for (let j = i + 1; j < Math.min(i + 10, lines.length); j++) {
                        const nextLine = lines[j].trim();
                        if (nextLine.includes(';') || nextLine.includes('}')) {
                            methodComplete = true;
                            break;
                        }
                    }
                }

                if (methodComplete) {
                    const methodNameIndex = line.indexOf(methodName);
                    const startColumn = methodNameIndex >= 0 ? methodNameIndex : 0;
                    const endColumn = startColumn + methodName.length;

                    methods.push({
                        name: methodName,
                        line: i,
                        startColumn: startColumn,
                        endColumn: endColumn,
                        signature: trimmed
                    });
                    console.log(`[javaParser] Found method: ${methodName} at line ${i}, columns ${startColumn}-${endColumn}`);
                }
            }
        }
    }

    console.log(`[javaParser] Total methods found: ${methods.length}`);
    return methods;
}

function extractJavaInterfaceDescriptionRegex(
    content: string,
    interfaceName?: string
): JavaInterfaceDescription | null {
    const masked = maskJavaCommentsAndStrings(content);
    const interfacePattern = /\binterface\s+([A-Za-z_$][\w$]*)/g;
    let match: RegExpExecArray | null;

    while ((match = interfacePattern.exec(masked)) !== null) {
        const name = match[1];
        const before = masked.substring(0, match.index).trimEnd();
        if (before.endsWith('@')) {
            continue;
        }
        if ((interfaceName && name !== interfaceName) || braceDepthBefore(masked, match.index) !== 0) {
            continue;
        }

        const openingBrace = masked.indexOf('{', interfacePattern.lastIndex);
        if (openingBrace < 0) {
            return null;
        }
        const closingBrace = findMatchingBrace(masked, openingBrace);
        if (closingBrace < 0) {
            return null;
        }

        const headerStart = interfacePattern.lastIndex;
        const header = masked.substring(headerStart, openingBrace);
        const parents = extractParentReferencesFromHeader(content, header, headerStart);

        const sourceLineStart = content.lastIndexOf('\n', match.index - 1) + 1;
        const interfaceSource = content.substring(sourceLineStart, closingBrace + 1);
        const lineOffset = countNewlines(content.substring(0, sourceLineStart));
        const methods = extractJavaMethodsRegex(interfaceSource).map(method => ({
            ...method,
            line: method.line + lineOffset
        }));

        return { name, methods, parents };
    }

    return null;
}

function extractParentReferencesFromHeader(
    content: string,
    header: string,
    headerStart: number
): JavaInterfaceParent[] {
    const extendsMatch = /\bextends\b/.exec(header);
    if (!extendsMatch) {
        return [];
    }

    const parentListStart = headerStart + extendsMatch.index + extendsMatch[0].length;
    const parentList = header.substring(extendsMatch.index + extendsMatch[0].length);
    const references: JavaInterfaceParent[] = [];
    let segmentStart = 0;
    let genericDepth = 0;

    for (let i = 0; i <= parentList.length; i++) {
        const char = parentList[i];
        if (char === '<') {
            genericDepth++;
        } else if (char === '>') {
            genericDepth = Math.max(0, genericDepth - 1);
        }

        if ((char === ',' && genericDepth === 0) || i === parentList.length) {
            const segment = parentList.substring(segmentStart, i);
            const typeMatch = /[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*/.exec(segment);
            if (typeMatch) {
                const absoluteOffset = parentListStart + segmentStart + typeMatch.index;
                const sourceName = typeMatch[0];
                const position = offsetToPosition(content, absoluteOffset);
                references.push({
                    name: sourceName.replace(/\s+/g, ''),
                    line: position.line,
                    startColumn: position.column,
                    endColumn: position.column + sourceName.length
                });
            }
            segmentStart = i + 1;
        }
    }

    return references;
}

function findMatchingBrace(content: string, openingBrace: number): number {
    let depth = 0;
    for (let i = openingBrace; i < content.length; i++) {
        if (content[i] === '{') {
            depth++;
        } else if (content[i] === '}') {
            depth--;
            if (depth === 0) {
                return i;
            }
        }
    }
    return -1;
}

function braceDepthBefore(content: string, offset: number): number {
    let depth = 0;
    for (let i = 0; i < offset; i++) {
        if (content[i] === '{') {
            depth++;
        } else if (content[i] === '}') {
            depth = Math.max(0, depth - 1);
        }
    }
    return depth;
}

function offsetToPosition(content: string, offset: number): { line: number; column: number } {
    const before = content.substring(0, offset);
    const line = countNewlines(before);
    const lastNewline = before.lastIndexOf('\n');
    return {
        line,
        column: offset - lastNewline - 1
    };
}

function countNewlines(content: string): number {
    return (content.match(/\n/g) || []).length;
}

function maskJavaCommentsAndStrings(content: string): string {
    let result = '';
    let state: 'code' | 'line-comment' | 'block-comment' | 'string' | 'char' = 'code';
    let escaped = false;

    for (let i = 0; i < content.length; i++) {
        const char = content[i];
        const next = content[i + 1];

        if (state === 'code') {
            if (char === '/' && next === '/') {
                state = 'line-comment';
                result += '  ';
                i++;
            } else if (char === '/' && next === '*') {
                state = 'block-comment';
                result += '  ';
                i++;
            } else if (char === '"') {
                state = 'string';
                escaped = false;
                result += ' ';
            } else if (char === "'") {
                state = 'char';
                escaped = false;
                result += ' ';
            } else {
                result += char;
            }
            continue;
        }

        if (char === '\n' || char === '\r') {
            result += char;
            if (state === 'line-comment') {
                state = 'code';
            }
            continue;
        }

        result += ' ';
        if (state === 'block-comment' && char === '*' && next === '/') {
            result += ' ';
            i++;
            state = 'code';
        } else if (state === 'string' || state === 'char') {
            if (escaped) {
                escaped = false;
            } else if (char === '\\') {
                escaped = true;
            } else if ((state === 'string' && char === '"') || (state === 'char' && char === "'")) {
                state = 'code';
            }
        }
    }

    return result;
}

function extractMethodParametersRegex(content: string, methodName: string): MethodParameter[] {
    const lines = content.split('\n');
    const parameters: MethodParameter[] = [];

    let inInterface = false;
    let enteredInterfaceBody = false;
    let braceLevel = 0;
    let foundMethod = false;
    let methodDeclaration = '';
    let methodStartLine = -1;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmedLine = line.trim();

        // Match actual interface declarations, not "interface" in comments
        if (!trimmedLine.startsWith('*') && !trimmedLine.startsWith('//') && /interface\s+\w+/.test(line)) {
            inInterface = true;
        }

        braceLevel += (line.match(/{/g) || []).length;
        braceLevel -= (line.match(/}/g) || []).length;

        if (inInterface && braceLevel > 0) {
            enteredInterfaceBody = true;
        }

        if (braceLevel === 0 && enteredInterfaceBody) {
            break;
        }

        if (!inInterface || braceLevel !== 1) {
            continue;
        }

        if (!foundMethod) {
            const methodRegex = new RegExp(`\\b${escapeRegex(methodName)}\\s*\\(`);
            if (methodRegex.test(line)) {
                foundMethod = true;
                methodStartLine = i;
                methodDeclaration = '';
                let startLine = Math.max(0, i - 10);

                for (let j = i - 1; j >= startLine; j--) {
                    const prevLine = lines[j].trim();
                    if (prevLine.startsWith('import ')) {
                        startLine = j + 1;
                        break;
                    }
                    if (prevLine.startsWith('package ')) {
                        startLine = j + 1;
                        break;
                    }
                    if (prevLine.endsWith(';') || prevLine.endsWith('}')) {
                        startLine = j + 1;
                        break;
                    }
                    if (prevLine.includes('interface')) {
                        startLine = j + 1;
                        break;
                    }
                }

                for (let j = startLine; j <= i; j++) {
                    methodDeclaration += lines[j] + '\n';
                }
            }
        } else {
            methodDeclaration += line + '\n';
        }

        if (foundMethod && (line.includes(';') || line.includes('{'))) {
            const params = parseMethodParameters(methodDeclaration, methodStartLine, lines);
            parameters.push(...params);
            break;
        }
    }

    console.log(`[javaParser] Found ${parameters.length} parameters for method ${methodName}`);
    return parameters;
}

function parseMethodParameters(
    declaration: string,
    startLine: number,
    lines: string[]
): MethodParameter[] {
    const parameters: MethodParameter[] = [];

    const cleanDeclaration = declaration
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '');

    const openParenIndex = cleanDeclaration.indexOf('(');
    if (openParenIndex === -1) {
        return parameters;
    }

    let parenLevel = 0;
    let closeParenIndex = -1;
    for (let i = openParenIndex; i < cleanDeclaration.length; i++) {
        if (cleanDeclaration[i] === '(') {
            parenLevel++;
        } else if (cleanDeclaration[i] === ')') {
            parenLevel--;
            if (parenLevel === 0) {
                closeParenIndex = i;
                break;
            }
        }
    }

    if (closeParenIndex === -1) {
        return parameters;
    }

    const paramList = cleanDeclaration.substring(openParenIndex + 1, closeParenIndex).trim();
    if (!paramList) {
        return parameters;
    }

    const paramStrings = splitParameters(paramList);

    for (const paramStr of paramStrings) {
        const trimmed = paramStr.trim();
        if (!trimmed) {
            continue;
        }

        const paramAnnotationMatch = trimmed.match(/@Param\s*\(\s*["']([^"']+)["']\s*\)/);
        const hasParamAnnotation = paramAnnotationMatch !== null;
        const annotationValue = paramAnnotationMatch ? paramAnnotationMatch[1] : null;

        let withoutAnnotations = trimmed.replace(/@\w+\s*\([^)]*\)/g, '').trim();
        withoutAnnotations = withoutAnnotations.replace(/@\w+/g, '').trim();

        const typeParamMatch = withoutAnnotations.match(/([\w.]+)(?:<[^>]+>)?\s+(\w+)/);

        if (typeParamMatch) {
            const paramType = typeParamMatch[1];
            const paramName = typeParamMatch[2];
            const effectiveParamName = annotationValue || paramName;

            let paramLine = startLine;
            let paramStartColumn = 0;
            let paramEndColumn = 0;

            for (let i = startLine; i < Math.min(startLine + 10, lines.length); i++) {
                const line = lines[i];

                if (hasParamAnnotation && annotationValue) {
                    const annotationRegex = new RegExp(`@Param\\s*\\(\\s*["']${escapeRegex(annotationValue)}["']\\s*\\)`);
                    if (annotationRegex.test(line)) {
                        paramLine = i;
                        const match = line.match(annotationRegex);
                        if (match && match.index !== undefined) {
                            const quotePos = line.indexOf(annotationValue, match.index);
                            if (quotePos >= 0) {
                                paramStartColumn = quotePos;
                                paramEndColumn = quotePos + annotationValue.length;
                            }
                        }
                        break;
                    }
                } else {
                    const paramNameRegex = new RegExp(`\\b${escapeRegex(paramName)}\\b`);
                    if (paramNameRegex.test(line) && !line.trim().startsWith('//')) {
                        paramLine = i;
                        const match = line.match(paramNameRegex);
                        if (match && match.index !== undefined) {
                            paramStartColumn = match.index;
                            paramEndColumn = match.index + paramName.length;
                        }
                        break;
                    }
                }
            }

            parameters.push({
                name: effectiveParamName,
                paramType: paramType,
                line: paramLine,
                startColumn: paramStartColumn,
                endColumn: paramEndColumn,
                hasParamAnnotation: hasParamAnnotation
            });

            console.log(`[javaParser] Found parameter: ${effectiveParamName} (${paramType}) at line ${paramLine}, hasParamAnnotation: ${hasParamAnnotation}`);
        }
    }

    return parameters;
}

function splitParameters(paramList: string): string[] {
    const params: string[] = [];
    let current = '';
    let bracketLevel = 0;

    for (let i = 0; i < paramList.length; i++) {
        const char = paramList[i];

        if (char === '<') {
            bracketLevel++;
            current += char;
        } else if (char === '>') {
            bracketLevel--;
            current += char;
        } else if (char === ',' && bracketLevel === 0) {
            params.push(current.trim());
            current = '';
        } else {
            current += char;
        }
    }

    if (current.trim()) {
        params.push(current.trim());
    }

    return params;
}

function skipGenericType(text: string, start: number): number {
    if (text[start] !== '<') {
        return -1;
    }
    let depth = 0;
    for (let i = start; i < text.length; i++) {
        if (text[i] === '<') {
            depth++;
        } else if (text[i] === '>') {
            depth--;
            if (depth === 0) {
                return i + 1;
            }
        }
    }
    return -1;
}

function extractMethodNameFromLine(trimmedLine: string): string | null {
    let lastWord = '';
    let i = 0;

    while (i < trimmedLine.length) {
        const ch = trimmedLine[i];

        if (ch === ' ' || ch === '\t') {
            i++;
            continue;
        }

        if (ch === '(') {
            return lastWord || null;
        }

        if (ch === '<') {
            const end = skipGenericType(trimmedLine, i);
            if (end === -1) {
                return null;
            }
            i = end;
            continue;
        }

        if (/[\w.]/.test(ch)) {
            let word = '';
            while (i < trimmedLine.length && /[\w.]/.test(trimmedLine[i])) {
                word += trimmedLine[i];
                i++;
            }
            lastWord = word;
            continue;
        }

        i++;
    }

    return null;
}

/**
 * Strip leading annotations from a line, returning the remainder.
 * e.g., "@Nullable Integer selectCount()" → "Integer selectCount()"
 *        "@Select("SELECT...")"           → "" (pure annotation)
 *        "@Nonnull @Param("id") Long id"  → not used for method extraction
 */
function stripLeadingAnnotations(line: string): string {
    let temp = line;
    while (temp.startsWith('@')) {
        // Remove @AnnotationName
        const annMatch = temp.match(/^@\w+/);
        if (!annMatch) {
            break;
        }
        temp = temp.substring(annMatch[0].length).trim();
        // Remove (args) if present
        if (temp.startsWith('(')) {
            let depth = 0;
            let j = 0;
            for (; j < temp.length; j++) {
                if (temp[j] === '(') {
                    depth++;
                } else if (temp[j] === ')') {
                    depth--;
                    if (depth === 0) {
                        break;
                    }
                }
            }
            if (depth !== 0) {
                break; // Unclosed paren, bail out
            }
            temp = temp.substring(j + 1).trim();
        }
    }
    return temp;
}
