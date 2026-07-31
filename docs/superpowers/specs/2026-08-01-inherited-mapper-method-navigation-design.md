# Inherited Mapper Method Navigation Design

## Context

XML-to-Java navigation currently resolves a mapper XML namespace to one Java mapper file and searches only methods declared directly in that file. It therefore cannot navigate an XML statement to a method inherited from a workspace parent interface (`BMapper` inheriting `AMapper.selectByPK`) or an external dependency (`MpUserMapper` inheriting `BaseMapper.selectById`). Existing integration tests intentionally record both cases as known gaps.

## Goal

Navigate an XML statement ID to the nearest matching Java method declaration across mapper-interface inheritance. Workspace inheritance must work from source without requiring the Java Language Server (Java LS). External dependency declarations must resolve through Java LS when it is available.

## Declaration Precedence

1. A method declared directly by the mapper named in the XML namespace wins.
2. Otherwise, search parent interfaces breadth-first by inheritance distance.
3. When multiple parents at the same distance declare the method, source-order of the `extends` list is the tie-breaker.
4. Existing name-only matching remains unchanged: overload parameter signatures are outside this change.

## Approaches Considered

### AST only

AST parsing can discover methods and parent references in workspace source, but it cannot inspect a Maven/Gradle dependency unless the extension independently locates and reads source or class JARs. Reimplementing build-tool classpaths and JAR source lookup is brittle and out of scope.

### Java LS only

Java LS can resolve workspace and dependency symbols, but making every inherited lookup depend on server availability would make local-source navigation slower and less reliable than the extension's existing parser-based behavior.

### Hybrid AST and Java LS

Use AST parsing for declarations and inheritance traversal. Resolve workspace parents with existing import/FQN and source-file helpers. Invoke Java LS only for a parent whose source file is not in the workspace. This is the selected approach.

## Components

### Interface parser

Extend the Java parsing layer with a scoped interface description containing:

- the top-level interface name;
- methods declared directly in that interface;
- ordered `extends` references with their source ranges and generic arguments removed from the lookup name.

Tree-sitter is the primary parser. A regex fallback preserves graceful behavior when WASM initialization is unavailable. Nested or unrelated interfaces in the same compilation unit must not contribute methods or parents.

### Method hierarchy resolver

Add a resolver whose public result is `vscode.Location | null`, rather than a filesystem path plus line/column. This permits both `file:` workspace sources and Java LS virtual documents such as `jdt://` dependency sources.

The resolver performs a breadth-first traversal with a maximum depth of 10. A visited key composed from URI and interface name prevents cycles. For each interface it checks direct methods before enqueueing ordered parents.

For a parent reference:

1. Resolve its fully-qualified name using imports, same-package rules, and existing type-resolution helpers.
2. If a matching workspace source file exists, enqueue its `file:` URI without using Java LS.
3. Otherwise, resolve the parent token with Java LS's definition provider and enqueue the returned Java/JDT document.

No persistent cache is added in this iteration; navigation is user-triggered and bounded, and correctness is more important than speculative caching.

### Java LS fallback

Java LS is invoked only during a navigation request and never during extension activation. The fallback:

- honors the request cancellation token;
- has a five-second total budget per navigation request;
- normalizes `Location` and `LocationLink` results;
- ignores XML locations and other non-Java targets, including results contributed by MyBatis Boost's own Java-to-XML provider;
- accepts ordinary Java files and virtual Java documents returned by the language server.

If Java LS is absent, not ready, times out, returns no usable target, or throws, the resolver logs a warning and continues or returns `null`. It does not display an error and does not affect extension activation.

## Provider Integration

`XmlToJavaDefinitionProvider` will request a method `Location` from the hierarchy resolver. Cursor-proportional mapping remains supported by applying the XML offset to the returned method range. Direct-method navigation therefore retains current behavior, while inherited methods may target a different file or URI.

Namespace-to-interface navigation is unchanged.

## Testing

### Unit tests

- AST extraction of generic, multiline, and multiple parent interfaces.
- Scoping to the requested top-level interface and ignoring nested same-named interfaces.
- Regex fallback for basic and multiline `extends` declarations.
- Direct declaration precedence and breadth-first nearest-parent selection.
- Source-order tie-breaking, cycle protection, and depth limit.
- Workspace-only inheritance without Java LS calls.
- Normalization of `Location` and `LocationLink`, filtering XML targets, virtual `jdt://` targets, cancellation, timeout, and Java LS failure.

### Extension Host integration tests

- `BMapper.xml selectByPK` navigates to `AMapper.selectByPK`.
- A child redeclaration wins over an inherited declaration.
- When Red Hat Java is available, `MpUserMapper.xml selectById` navigates to a document containing `BaseMapper.selectById`.
- When Java LS is unavailable, external inheritance returns no target without throwing.

The reporter's existing uncommitted XML formatting changes are preserved but excluded from feature commits.

## Non-goals

- Java-to-XML navigation from inherited methods that are not physically present in the child mapper.
- Overload selection based on parameter types or XML metadata.
- Reimplementing Maven/Gradle classpath or source-JAR discovery.
- Making Red Hat Java an activation or installation dependency.
