# Change Log

English | [简体中文](CHANGELOG.zh-cn.md)

All notable changes to the "mybatis-boost" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [0.3.21] - 2026-12-14

### Fixed

- **Mapper interfaces longer than 100 lines silently unmapped** ([#55](https://github.com/young1lin/mybatis-boost/issues/55)): When a mapper interface exceeded the initial parse window and tree-sitter returned `null` / `false` without throwing, `extractJavaNamespace` and `isMyBatisMapper` skipped the regex fallback. Both now fall through to a top-level-only regex fallback, and `FileMapper` now passes the configured `mybatis-boost.javaParseLines` setting instead of hardcoding 100
- **XML parameter Ctrl+Click failing after 20 lines** ([#54](https://github.com/young1lin/mybatis-boost/issues/54)): `extractStatementIdFromPosition` previously scanned backward at most 20 lines from the cursor, breaking parameter navigation (`#{...}` / `${...}`) inside longer SQL statements. It now tracks statement open/close tags from the start of the file without leaking across closed or self-closing statements
- **Inherited-mapper navigation edge cases** ([#53](https://github.com/young1lin/mybatis-boost/issues/53)): Wrapped `resolveFullyQualifiedType` in `JavaMethodHierarchyResolver`'s Java LS timeout budget and added a timeout guard to `resolveTypeViaLS` workspace symbol queries; made `extractJavaInterfaceDescriptionFromContent` fall back to regex when AST returns `null`, and added a root-file fallback when a non-public interface name differs from its file stem

## [0.3.20] - 2026-12-09

### Added

- **Navigate to inherited mapper methods**: an XML statement now jumps to the mapper method that actually declares it, even when the method comes from a parent class or interface (including the MyBatis-Plus base mappers). Resolution runs through the Java parser, the tree-sitter parser and the XML-to-Java definition provider, and follows the method hierarchy across superclasses and implemented interfaces
- **Activation diagnostics**: staged activation timings are now logged, so a slow start in a large multi-service workspace can be traced step by step

### Changed

- The Java integration project moved under `fixtures/`, and new MyBatis-Plus integration tests cover inherited mapper navigation

## [0.3.18] - 2026-07-06

### Fixed

- **Activation timeout in large multi-service workspaces** ([#46](https://github.com/young1lin/mybatis-boost/issues/46)): With many Spring Boot services in one workspace, activation could take up to ~120s and time out. `FileMapper.initialize()` no longer scans the workspace upfront — it only wires up file watchers, and mappings are resolved lazily per file/project on demand and cached
- **Broken workspace exclude glob**: `WORKSPACE_EXCLUDE_PATTERN` had spaces inside the brace group (`{ node_modules,... }`), so the alternatives never matched and `findFiles` descended into `node_modules`, `target`, `.git`, etc. — a silent multiplier on the #46 timeout. Spaces removed
- **Repeated full-workspace rescans per lookup**: every Java↔XML resolution used to re-run `findFiles('**/*.java' | '**/*.xml')` and verify each match. Replaced with a lazy per-project namespace index, built once per project and reused. Java-side lookup now uses a bounded package-path search instead of scanning all Java files
- **Stale cache when file-watcher events are missed**: on network/virtual drives, containers, or bulk out-of-editor edits (e.g. CLI tools), OS watcher events can be missed, leaving the index effectively permanent. Added a 30s TTL backstop that forces a rebuild, plus verify-before-return so a stale index never yields a wrong file
- **Watcher leak on Refresh / Clear Cache**: re-initialization now disposes existing watchers first, so `initialize()` is idempotent and change handlers no longer double-fire
- **Cross-module mapper XML resolution**: lazy per-project scoping still finds mapper XML in a sibling module of the same multi-module project. Project root resolves to the outermost build file (aggregate parent `pom.xml` / root `build.gradle`) within the workspace folder boundary — sibling modules of one project stay visible, while independent services (the #46 setup) keep separate roots and are never scanned together

### Changed

- **Activation events** ([#46](https://github.com/young1lin/mybatis-boost/issues/46)): Replaced the broad `workspaceContains:**/*.java` with targeted `onLanguage:java`, `onLanguage:xml`, `onDebugAdapterProtocolTracker:java`, plus `workspaceContains` for `pom.xml` / `build.gradle` / `build.gradle.kts`. Lazy initialization keeps activation cheap even though the triggers are now language-based

### Tests

- Added unit tests for the lazy per-project index, TTL self-healing, project-root resolution, and activation config (`FileMapper.test.ts`, `activationConfig.test.ts`, expanded `projectDetector.test.ts`)
- Added a vscode mock helper for unit-testing watcher/index behavior

## [0.3.17] - 2026-03-24

### Fixed

- **Multi-module same-namespace navigation** ([#45](https://github.com/young1lin/mybatis-boost/issues/45)): In workspaces with multiple modules containing identically named mappers (same fully-qualified namespace), `jumpToXml` now correctly navigates to the XML file within the same module instead of the first match found workspace-wide
  - Added **longest common path prefix** algorithm to prefer same-module XML/Java files when multiple namespace matches exist
  - Enhanced **Quick Paths** with `src/main/resources` root patterns (`mapper/`, `mappers/`, `mybatis/`) for faster same-module discovery
  - Applied same-module preference to `getJavaPath()` (XML→Java) and `handleXmlFileCreate()` (file watcher)
- **Regex fallback interface detection**: Fixed `extractJavaNamespaceRegex` matching `"interface"` inside Javadoc comments (e.g., `"mapper interface for testing"` was parsed as interface name `for`), causing namespace extraction and method parsing to fail silently
  - `extractJavaNamespaceRegex`: Anchored regex to line start with `/m` flag
  - `extractJavaMethodsRegex` / `extractMethodParametersRegex`: Added comment-line guard before interface detection
- **Windows drive letter normalization**: `normalizePath()` now lowercases drive letters (`C:` → `c:`) to prevent cache key mismatches
- **Java class file lookup fallback**: `findJavaClassFile()` now has a Tier 2 fallback that searches by simple class name + verifies `package` declaration, for projects with non-standard directory layouts

### Tests

- Added 9 unit tests for `getCommonPrefixLength` (cross-module, same-module, Windows paths, edge cases)
- Fixed 5 pre-existing integration test failures (`definitionProviders`, `fileMapper`, `xmlParameterNavigation`)
- Enabled previously skipped integration test suites (`definitionProviders`, `fileMapper`)
- Added multi-module fixture project (`src/test/fixtures/multi-module-project/`) with same-namespace mappers across modules

### Added

- **Multi-module test project**: `src/test/fixtures/java-project/multi-module-test/` with `order-module` and `payment-module` sharing identical `CommonMapper` namespace for manual verification

## [0.3.16] - 2026-03-21

### Refactored

- **Shared utilities**: Introduced `LRUCache`, `navigationUtils` (cursor mapping, XML attribute matching, Java class file lookup), `xmlUtils` (comment stripping with strict vs line-preserving modes), `stringUtils`, and `javaTypeUtils`
- **Java type resolution**: Added `javaTypeResolver` (tree-sitter availability → import-based resolution → Java Language Server → regex + same-package fallback) and `javaLSHelper` (workspace symbols, document symbols for fields)
- **Core integration**: `FileMapper` and `ParameterValidator` now use the shared `LRUCache`; SQL/XML parsing paths reuse the new helpers (`SqlComposer`, `parameterParser`, providers)
- **Definition providers**: Removed duplicated logic across XML providers; shared helpers for proportional cursor mapping and attribute matching

### Fixed

- **Parameter validation cache**: Field name cache is cleared when Java files change on disk outside the editor, via a workspace `FileSystemWatcher` on `**/*.java` (full cache clear + revalidation of open XML mapper documents)

### Tests

- Expanded unit coverage for new utilities and parsers (`navigationUtils`, `xmlUtils`, `javaTypeResolver`, `javaLSHelper`, and related parser tests)

## [0.3.15] - 2026-02-11

### Added

- 📚 **Claude Code Integration Documentation**: Added project-specific documentation for Claude Code AI assistant integration
  - Added `.claude/commands/commit-push.md`: Custom command documentation for staging, committing, and pushing changes
  - Added `.claude/rules/Code-Writer.md`: Project-specific code writing rules for MyBatis Boost development
  - Includes AST-first parsing approach guidelines, performance requirements, and testing strategies
  - Ensures consistent code quality and AI-assisted development practices

### Refactored

- 🔧 **Java Parser Migration to AST-Based Parsing**: Replaced regex-based Java parsing with tree-sitter WASM AST parser
  - **New Parser**: Added `javaTreeSitterParser.ts` with singleton lazy WASM initialization
    - AST-based extraction for methods, parameters, fields, namespace, and mapper detection
    - WebAssembly performance for computationally intensive parsing tasks
    - Lazy initialization pattern with graceful fallback
  - **Fallback Mechanism**: Wrapped `javaParser.ts` and `javaFieldParser.ts` public APIs with try/catch
    - Primary: tree-sitter AST parser (accurate syntax tree traversal)
    - Fallback: Regex-based parser (when WASM initialization fails)
  - **Bug Fixes**:
    - Fixed regex fallback for annotation-prefixed methods (e.g., `@Nullable int count()`)
    - Added `stripLeadingAnnotations()` to handle methods starting with annotations
  - **Provider Updates**: Refactored `JavaToXmlCodeLensProvider` and `JavaToXmlDefinitionProvider`
    - Use `extractJavaMethodsFromContent()` instead of inline regex patterns
  - **Build System**: Updated `esbuild.js` to copy WASM files to `dist/wasm/`
  - **Testing**: Fixed `GeneratorViewProvider.test.ts` fs mock to only intercept `.html` files
    - Allows WASM to load properly during test suite (0 pending, was 37)
    - Added 14 annotation-prefixed method tests + 37 tree-sitter AST tests

### Technical Details

- **tree-sitter WASM**: Uses `web-tree-sitter` with `tree-sitter-java` WASM grammar
- **Error Handling**: AST failures log warnings and fall back to regex gracefully
- **Performance**: WASM provides superior parsing performance for large Java files
- **Compatibility**: Maintains backward compatibility through regex fallback

## [0.3.14] - 2026-02-04

### Fixed

- 🔧 **XML Formatter selectKey Tag Support**: Fixed critical formatting bug where `<selectKey>` tags inside `<insert>` statements were completely destroyed during formatting
  - **Problem**: `<selectKey keyProperty="id" order="AFTER" resultType="java.lang.Long">` was mangled to `< selectKey keyProperty = "id" ORDER = "AFTER"...>`, and all content after `</selectKey>` (including `<trim>` and `<if>` blocks) was lost entirely
  - **Root Cause 1**: `selectKey` was missing from the CST parser's recognized dynamic tags list, causing it to be treated as raw SQL text and mangled by the SQL formatter
  - **Root Cause 2**: The parser would break on ANY `</` closing tag sequence, not just known tags - so `</selectKey>` caused the parser to stop, losing all subsequent content
  - **Solution**: Added `selectKey` to the recognized dynamic tags list and made the parser only break on closing tags of known dynamic tags
  - Added 6 new unit tests for `<selectKey>` tag preservation and unknown closing tag robustness

### Technical Details

- **DYNAMIC_TAGS Update**: Added `selectkey` to the formatter's recognized tag list in `MybatisSqlFormatter.ts`
- **Parser Robustness**: Updated `parseNodes()` and `parseText()` in the CST parser to peek ahead at closing tag names before breaking - unknown closing tags are now consumed as text instead of causing early termination
- **Case Sensitivity**: Tag matching uses `.toLowerCase()` comparison, so `<selectKey>`, `<SelectKey>`, `<SELECTKEY>` all work correctly while preserving original case in output

## [0.3.13] - 2026-02-03

### Fixed

- 🔧 **XML Formatter HTML Entity Preservation**: Fixed issue where HTML entities (`&gt;`, `&lt;`, `&amp;`, etc.) were being broken during SQL formatting
  - **Problem**: HTML entities like `&gt;=` and `&lt;=` were incorrectly split into `& gt;` and `& lt;` with spaces and newlines
  - **Solution**: Extract HTML entities as placeholders before formatting and restore them after
  - **Supported entities**: All named entities (`&gt;`, `&lt;`, `&amp;`, `&quot;`, `&apos;`) and numeric entities (`&#60;`, `&#x3C;`)
  - Added 7 new unit tests for HTML entity preservation

- 🔧 **Parameter Validation Improvements**: Fixed multiple issues with MyBatis parameter validation
  - **Single Primitive Parameter**: Fixed validation error for single primitive/built-in type parameters without `@Param` annotation
    - MyBatis allows any parameter name in XML for single primitive parameters (e.g., `String`, `Integer`, `Long`)
    - Now correctly skips validation when any name is allowed
  - **Default Argument Names**: Added support for MyBatis default argument names (`arg0`, `arg1`, `param1`, `param2`)
    - When parameters don't have `@Param` annotations, MyBatis provides these default names
    - Prevents false positive errors when using default argument names
  - **Collection Parameter Names**: Added support for single collection parameter default names
    - MyBatis allows `list`, `collection`, `array` as parameter names for single collection parameters
  - Added 5 new unit tests for parameter validation scenarios

### Technical Details

- **HTML Entity Extraction**: Added `extractHtmlEntities()` and `restoreHtmlEntities()` methods in `MybatisSqlFormatter.ts`
- **Parameter Validation Logic**: Enhanced `validateStatement()` in `ParameterValidator.ts` to handle:
  - Single primitive parameters without `@Param` (skip validation)
  - Default MyBatis argument names (`arg0`, `param1`, etc.)
  - Single collection parameter default names (`list`, `collection`, `array`)

## [0.3.12] - 2026-01-21

### Fixed

- 🔧 **SQL Formatting Improvements**: Fixed multiple SQL formatting issues in MyBatis XML files
  - **SET Clause Indentation**: Fixed issue where only the first column after `SET` was properly indented while subsequent columns lost their indentation
    - Root cause: CST parser was splitting SQL by MyBatis parameters (`#{...}`), causing each fragment to be formatted independently
    - Solution: Use placeholder-based approach - extract parameters before formatting, format complete SQL, then restore parameters
  - **Parenthesis Alignment**: Fixed parenthesis alignment issue in dynamic SQL with incomplete fragments
    - Example: `AND\n(` inside `<if>` tags now maintains consistent indentation
    - Root cause: When sql-formatter fails to parse incomplete SQL fragments, the error handler was only indenting the first line
    - Solution: Apply proper indentation to ALL lines in both success and error paths
  - **CDATA Block Preservation**: Fixed CDATA blocks being incorrectly formatted
    - CDATA content like `<![CDATA[ date >= #{start} AND date < #{end} ]]>` is now preserved as single line
    - Solution: Extract CDATA blocks before formatting and restore them after
  - **XML Comment Preservation**: Fixed XML comments being corrupted during formatting
    - Comments like `<!--SELECT * FROM t_data-->` were being broken into `< ! --SELECT...`
    - Solution: Extract XML comments before any processing and restore them after formatting
  - Added 12 new unit tests covering all formatting fixes

## [0.3.11] - 2026-01-20

### Added

- ⚙️ **Parameter Validation Toggle**: Added new configuration option `mybatis-boost.enableParameterValidation` to enable/disable real-time parameter validation in MyBatis XML files
  - **Default**: `true` (enabled)
  - **Real-time Toggle**: Configuration changes take effect immediately without requiring extension reload
  - **Behavior when enabled**: Validates `#{param}` and `${param}` references against Java method parameters and entity fields
  - **Behavior when disabled**: Clears all parameter validation diagnostics and skips validation
  - **Use case**: Useful for projects with custom parameter patterns or when validation causes performance issues
  - Listens to `onDidChangeConfiguration` events for instant updates
  - Added public `isEnabled()` method for debugging and testing
  - Added 8 comprehensive unit tests for the configuration toggle feature

## [0.3.9] - 2025-11-26

### Changed

- 🎨 **SQL Log Display Refactoring**: Replaced output channel with interactive WebView panel for better SQL log viewing experience
  - **Previous**: SQL logs displayed in VS Code output channel (plain text, limited interaction)
  - **New**: SQL logs displayed in dedicated WebView sidebar panel with rich features
  - **Features**:
    - **Card-based Layout**: Each SQL execution displayed as a card with clear visual separation
    - **Real-time Filtering**: Search/filter SQL logs by mapper name or SQL content
    - **Auto-scroll Control**: Toggle auto-scroll to latest SQL with floating button (enabled by default)
    - **One-click Copy**: Copy SQL to clipboard with visual feedback
    - **Execution Metadata**: Display mapper name, execution time, and timestamp in card header
    - **Slow Query Highlighting**: Visual indication for slow queries (execution time display)
    - **Clear All Records**: Clear all SQL logs with single button click
    - **Empty State**: Friendly empty state message when no SQL logs are captured
  - **Implementation**:
    - Created `MybatisLogViewProvider` class implementing `vscode.WebviewViewProvider`
    - Removed `SqlOutputChannel` class (replaced by WebView)
    - Updated `ConsoleInterceptor` and `DebugTrackerFactory` to use new WebView provider
    - Added WebView view registration in `extension.ts`
    - WebView panel accessible via sidebar (view type: `mybatis-boost.logView`)
  - **Benefits**:
    - Better visual organization of SQL logs
    - Improved searchability and filtering capabilities
    - More interactive and user-friendly interface
    - Consistent with modern VS Code extension UX patterns
    - Better performance for large number of SQL logs

### Fixed

- 🔧 **Unit Test Fixes**: Fixed unit tests and improved code quality
  - Fixed `DynamicSqlHighlighter.test.ts` test cases
  - Fixed `GeneratorViewProvider.test.ts` test cases
  - Added comprehensive VS Code mock helpers (`vscode-mock.js`) for better test isolation
  - Improved `parameterParser.ts` comments and documentation

### Refactored

- 📁 **Documentation Organization**: Moved documentation files to `/docs` directory for better project structure
  - Moved `CURSOR_MCP_SETUP.md` → `docs/CURSOR_MCP_SETUP.md`
  - Moved `MCP_SERVER.md` → `docs/MCP_SERVER.md`
  - Moved `PRD.md` → `docs/PRD.md`
  - Improved project organization and documentation discoverability

## [0.3.8] - 2025-11-17

### Added

- ✨ **Dynamic SQL Syntax Highlighting**: SQL keywords in MyBatis XML mapper files are now highlighted with IntelliJ IDEA-style colors
  - Highlights SQL keywords in both **SQL statement tags** (`<select>`, `<insert>`, `<update>`, `<delete>`, `<sql>`) and **dynamic SQL tags** (`<if>`, `<where>`, `<set>`, `<foreach>`, etc.)
  - Default color: `#CC7832` (IntelliJ IDEA style orange)
  - Keywords: `SELECT`, `FROM`, `WHERE`, `AND`, `OR`, `JOIN`, `UPDATE`, `DELETE`, `INSERT`, `FOR`, `NULL`, etc.
  - **Smart filtering**: Excludes keywords in XML tag attributes (e.g., `test="category != null"`) and OGNL expressions (e.g., `#{name and value}`)
  - **Configurable**:
    - `mybatis-boost.highlightDynamicSql`: Enable/disable highlighting (default: `true`)
    - `mybatis-boost.dynamicSqlKeywordColor`: Customize keyword color (default: `#CC7832`)
  - Automatically updates when configuration changes
  - Supports `FOR UPDATE` clause for row locking in MySQL/PostgreSQL/Oracle

## [0.3.7] - 2025-11-13

### Fixed

- 🔧 **SQL Formatter Idempotency Issues**: Fixed spacing accumulation and comma placement bugs to ensure consistent formatting results
  - **Issue #1: Commas on Separate Lines**
    - **Problem**: sql-formatter v15 was placing commas on separate lines (leading comma style)
      ```sql
      SET
        name = #{name}
      ,
        age = #{age}
      ```
    - **Solution**: Added `postprocessCommas()` method in `cleanupFormatting()` to move leading commas to end of previous line
    - **Result**: Commas now properly placed at end of lines
      ```sql
      SET
        name = #{name},
        age = #{age},
      ```

  - **Issue #2: Spacing Accumulation on Repeated Formatting (XML Provider Level)**
    - **Problem**: When formatting multiple times without saving, leading spaces accumulated exponentially
    - **Root Cause**: `trim()` only removes outer whitespace, not per-line indentation
    - **Solution**: Added `normalizeIndentation()` method in `MybatisXmlFormattingProvider.formatStatementTags()`
      - Finds minimum indentation across all lines
      - Removes baseline indentation before formatting
      - Prevents accumulation while preserving relative indentation

  - **Issue #3: Spacing Accumulation on Repeated Formatting (CST Formatter Level)**
    - **Problem**: Even with XML provider fix, spacing still accumulated when repeatedly pressing format key
      - First format: `user` line has 16 spaces
      - Second format: `user` line has 24 spaces (+8)
      - Third format: `user` line has 32 spaces (+8)
      - Continued to 88+ spaces...
    - **Root Cause**:
      - CST formatter's `formatSql()` preserved indentation from previous formatting
      - When SQL like `INSERT INTO\n        user` (second line has 8 spaces) was passed to sql-formatter
      - sql-formatter added MORE spacing on top of existing 8 spaces
      - Next cycle: preserved spacing increased, creating exponential growth
    - **Solution**: Modified `normalizeSqlIndentation()` in `MybatisCstFormatter.formatSql()` to:
      - Remove ALL leading spaces from every line using `trimStart()`
      - Ensures sql-formatter receives completely clean input without pre-existing indentation
      - sql-formatter then applies its own consistent indentation rules

  - **Issue #4: Missing Space Between SQL Operators and MyBatis Parameters**
    - **Problem**: SQL formatted as `id =#{id}` instead of `id = #{id}` (missing space before parameter)
      ```sql
      WHERE
          id =#{id}
      AND name =#{name}
      ```
    - **Root Cause**:
      - CST parser creates separate nodes for SQL text (`"WHERE id ="`) and parameters (`"#{id}"`)
      - `formatRoot()` and `formatTag()` joined nodes directly without checking for needed spacing
      - Result: concatenation produced `"WHERE id =#{id}"` without space
    - **Solution**: Created `formatChildren()` helper method with intelligent spacing logic
      - When current node is 'param' type AND previous node is 'sql' type
      - Check if previous node doesn't end with whitespace
      - Add space before parameter: `"WHERE id =" + " " + "#{id}" = "WHERE id = #{id}"`
      - Applied in both `formatRoot()` and `formatTag()`
    - **Result**: Proper spacing between operators and parameters
      ```sql
      WHERE
          id = #{id}
      AND name = #{name}
      ```

  - **Implementation Details**:
    - **MybatisSqlFormatter.postprocessCommas()**: Converts leading comma style to trailing comma style
    - **MybatisXmlFormattingProvider.normalizeIndentation()**: Removes baseline indentation from extracted XML content
    - **MybatisCstFormatter.normalizeSqlIndentation()**: Removes ALL leading spaces before sql-formatter processing
    - **MybatisCstFormatter.formatChildren()**: Ensures proper spacing between SQL nodes and parameter nodes

  - **Testing**:
    - ✅ Manual verification: 10 repeated formats maintain stable spacing (max 4 spaces)
    - ✅ Idempotency test: `format(format(x)) === format(x)`
    - ✅ All 243 unit tests passing
    - ✅ Formatting is now truly idempotent regardless of input indentation

  - **Impact**:
    - Users can press format key multiple times without spacing accumulation
    - Consistent output whether formatting clean SQL or pre-formatted SQL
    - Fixes reported issue of spacing growing to 88+ spaces
    - No commas appearing on separate lines

## [0.3.6] - 2025-11-13

### Changed

- 🎨 **MyBatis SQL Console Output Format Refactoring**: Modernized SQL log output to SQL comment style
  - **Previous Format**:
    ```
    [2025-11-13T20:29:01.648+08:00]
    Mapper: c.y.m.b.i.t.m.U.listAllByUserId
    Thread: 166244 [main]
    SQL:
    SELECT ...
    Time: 0ms
    ```
  - **New Format** (SQL comment style):
    ```sql
    -- Mapper: com.example.mapper.UserMapper.updateById
    -- Thread: [http-nio-8080-exec-1]
    -- Execution Time: 12ms
    -- Rows Affected: 1

    UPDATE `user_info`
    SET `username` = 'john_doe',
        `email` = 'john@example.com'
    WHERE `id` = 123;
    ```
  - **Changes**:
    - All metadata now formatted as SQL comments with `--` prefix
    - Removed timestamp from output (cleaner display)
    - Thread info simplified to show only thread name in brackets
    - Renamed "Time" to "Execution Time" for clarity
    - Added "Rows Affected" field extracted from Total/Updates lines
    - Added empty line separator between metadata and SQL
    - Removed "SQL:" label (SQL speaks for itself)
  - **Implementation**:
    - Added `extractThreadName()` helper method to parse thread info
    - Added `extractRowsAffected()` helper method to extract row count from Total/Updates lines
    - Updated `show()` method in `SqlOutputChannel.ts` to use new format
  - **Benefits**:
    - More professional SQL comment style
    - Better readability when copying SQL to database tools
    - Consistent with industry-standard SQL logging practices
    - Metadata doesn't interfere with SQL syntax highlighting

### Added

- ⚙️ **Configurable History Size Limit**: Added memory management for SQL log history
  - **Configuration**: `mybatis-boost.console.historyLimit`
    - **Type**: number
    - **Default**: 5000
    - **Range**: 100 - 50000
    - **Description**: Maximum number of SQL logs to keep in history (for export feature)
  - **Implementation**:
    - Added private method `addToHistory()` to centralize history management
    - Automatic pruning of oldest entries when limit is exceeded (FIFO)
    - Updated `show()`, `showError()`, and `showInfo()` to use `addToHistory()`
  - **Benefits**:
    - Prevents unbounded memory growth in long-running sessions
    - Configurable limit allows users to balance memory usage vs. history depth
    - Maintains export functionality while controlling resource consumption
  - **Testing**: All 243 unit tests passing

## [0.3.4] - 2025-11-13

### Fixed

- 🔧 **SQL Formatter Architecture Refactoring**: Migrated from placeholder-based to CST-based (Concrete Syntax Tree) architecture
  - **Issue**: The previous placeholder-based formatter couldn't maintain proper indentation for nested dynamic tags
    - Nested tags like `<trim><if></if></trim>` were placed on the same line
    - Child tags (`<if>`) had no indentation under parent tags (`<trim>`)
    - Multi-level nested structures lost their hierarchical indentation
  - **Root Cause**:
    - MybatisSqlFormatter used placeholder replacement which flattened the tag hierarchy
    - MybatisXmlFormattingProvider used `line.trim()` which removed ALL indentation including relative indentation from nested tags
  - **Solution**:
    - **CST-based Architecture**: Implemented Concrete Syntax Tree parser and formatter
      - Created 4 node types: `RootNode`, `TagNode`, `SqlNode`, `ParamNode`
      - Each node tracks its depth for proper indentation calculation
      - Formatter renders CST back to text with depth-based indentation
    - **Relative Indentation Preservation**: Fixed `buildFormattedContent()` in MybatisXmlFormattingProvider
      - Find minimum indentation across all lines as baseline
      - Remove only baseline indentation, preserve relative indentation differences
      - Add target indentation while maintaining hierarchy
  - **Implementation Details**:
    - `MybatisSqlParser`: Parses SQL and dynamic tags into CST structure
    - `MybatisCstFormatter`: Renders CST with proper hierarchical indentation
    - `formatTag()`: Distinguishes nested tags from plain content, preserves all formatting for nested structures
    - `buildFormattedContent()`: Uses `line.substring(minIndent)` instead of `line.trim()`
  - **Features**:
    - ✅ Correctly handles nested tags at any depth level
    - ✅ Maintains proper indentation hierarchy (4 spaces per level by default)
    - ✅ Supports configurable tab width (e.g., 4 spaces via `tabWidth: 4`)
    - ✅ Preserves all MyBatis parameters and dynamic SQL tags
    - ✅ Added `debugPrintCst()` method for CST structure debugging
  - **Testing**:
    - Added 13 new comprehensive tests for nested tag indentation
    - All 243 unit tests passing
    - Verified correct indentation at 4+ depth levels
  - **Result**: Perfect hierarchical indentation for nested dynamic SQL tags

### Example

**Before Fix:**
```xml
<insert id="insertSelective" parameterType="com.example.DemoItemPO">
INSERT INTO demo_item <trim prefix="(" suffix=")" suffixOverrides=","><if test="id != null">id,</if><if test="actId != null">act_id,</if></trim> VALUES ...
</insert>
```
❌ Issues:
- `<trim>` and `<if>` on the same line
- `<if>` has no indentation under `<trim>`
- All content flattened to same indentation level

**After Fix (4-space indentation):**
```xml
<insert id="insertSelective" parameterType="com.example.DemoItemPO">
    INSERT INTO demo_item
    <trim prefix="(" suffix=")" suffixOverrides=",">
        <if test="id != null">
            id,
        </if>
        <if test="actId != null">
            act_id,
        </if>
    </trim>
    VALUES
    <trim prefix="(" suffix=")" suffixOverrides=",">
        <if test="id != null">
            #{id},
        </if>
    </trim>
</insert>
```
✅ Perfect:
- Each tag on separate line
- `<if>` indented 4 spaces under `<trim>`
- Content indented 4 more spaces under `<if>`
- Hierarchical indentation maintained throughout

## [0.3.3] - 2025-11-13

### Fixed

- 🐛 **Parameter Validation in XML Comments**: Fixed incorrect parameter validation inside XML comments
  - **Issue**: The parameter validator was incorrectly checking parameters inside XML comments (`<!-- -->`), causing false error diagnostics for commented-out code
  - **Solution**: Added `removeXmlComments()` function to strip all XML comments before parameter extraction
  - **Implementation**:
    - Regex pattern `<!--[\s\S]*?-->` removes both single-line and multi-line XML comments
    - Applied comment removal in `extractParametersFromLine()`, `extractLocalVariables()`, and `extractAttributeReferences()`
    - Handles CDATA sections inside comments correctly
  - **Result**: Parameters like `#{startDate}` and `#{endTime}` inside commented sections are no longer validated
  - **Testing**: Added comprehensive unit tests in `parameterParser.xmlComments.test.ts` covering various comment scenarios
  - **All Tests Pass**: 243 unit tests passing

### Example

**Before Fix:**
```xml
<select id="selectAgeByUserId" resultType="java.math.BigDecimal">
    select sum(age) from user where id = #{id}
    <!-- <if test="startDate != null ">
        <![CDATA[AND close_time >= #{startDate}]]>
    </if> -->
</select>
```
❌ Error: Parameter 'startDate' is not defined (even though it's commented out)

**After Fix:**
```xml
<select id="selectAgeByUserId" resultType="java.math.BigDecimal">
    select sum(age) from user where id = #{id}
    <!-- <if test="startDate != null ">
        <![CDATA[AND close_time >= #{startDate}]]>
    </if> -->
</select>
```
✅ No error: Commented parameters are correctly ignored

## [0.3.2] - 2025-11-12

### Added

- ✨ **MyBatis XML Formatter**: Professional SQL formatting for MyBatis Mapper XML files
  - **Trigger**: Press `Alt+Shift+F` (Windows/Linux) or `Cmd+Shift+F` (Mac) to format XML files
  - **Intelligent Formatting**:
    - Formats SQL content in `<select>`, `<insert>`, `<update>`, `<delete>` tags
    - Preserves all MyBatis dynamic SQL tags (`<if>`, `<foreach>`, `<where>`, `<set>`, `<trim>`, `<bind>`, `<include>`, `<choose>`, `<when>`, `<otherwise>`)
    - Handles nested dynamic tags recursively (innermost to outermost)
    - Skips `<sql>` fragment tags (preserves original formatting)
    - Skips CDATA blocks (preserves original formatting)
  - **IDEA-Style Formatting**: Matches IntelliJ IDEA's default SQL formatting behavior
    - Keywords (SELECT, FROM, WHERE, AND, SET) on separate lines
    - Proper indentation after keywords (2 spaces by default)
    - Logical operators (AND/OR) with newline before condition
    - Each column/condition on separate line for readability
  - **MyBatis Parameter Preservation**:
    - Fully preserves `#{paramName}` and `${paramName}` syntax
    - Maintains parameter order and content
    - Converts parameters to `?` placeholders during formatting for better SQL structure recognition
    - Restores original MyBatis parameters after formatting
  - **Auto-Detection**: Automatically detects SQL dialect (MySQL, PostgreSQL, Oracle, SQL Server)

- ⚙️ **Configuration Options** (`mybatis-boost.formatter.*`):
  - `enabled` (default: `true`): Enable/disable XML formatter (changes take effect immediately)
  - `language` (default: `auto`): SQL dialect for formatting
    - Options: `auto`, `mysql`, `postgresql`, `plsql`, `tsql`, `db2`, `hive`, `mariadb`, `n1ql`, `redshift`, `spark`, `snowflake`, `bigquery`
  - `keywordCase` (default: `upper`): Keyword case transformation (upper/lower/preserve)
  - `tabWidth` (default: `2`): Indentation width (IDEA default: 2 spaces)
  - `indentStyle` (default: `standard`): Indentation style (standard/tabularLeft/tabularRight)
  - `denseOperators` (default: `false`): Remove spaces around operators

### Fixed

- 🐛 **Formatter Spacing Issues**: Resolved extra blank lines and indentation problems
  - Fixed: Extra blank line between keywords and dynamic tags (e.g., `SELECT` and `<include>`)
  - Fixed: Extra blank line between keywords and content (e.g., `VALUES` and `<foreach>`)
  - Fixed: Missing indentation inside dynamic tags
  - **Solution**: Detect if placeholder is alone on line and skip adding leading newline
  - **Result**: Clean formatting without unnecessary empty lines and proper indentation (Style A: extra 2-space indent inside dynamic tags)

### Technical Details

- **5-Step Formatting Process**:
  1. Extract dynamic tags → replace with placeholders
  2. Replace MyBatis parameters (`#{name}`, `${param}`) → `?` placeholders (NEW)
  3. Format SQL using sql-formatter library
  4. Restore MyBatis parameters from `?` back to original (NEW)
  5. Restore dynamic tags with proper indentation

- **Core Components**:
  - `MybatisSqlFormatter`: Core formatting engine with placeholder replacement strategy
    - `extractDynamicTags()`: Recursive tag extraction (handles nested tags)
    - `replaceMyBatisParams()`: Converts MyBatis params to `?` for better formatting
    - `restoreMyBatisParams()`: Restores original MyBatis parameters
    - `restoreDynamicTags()`: Restores tags with proper indentation (Style A)
    - `detectDialect()`: Auto-detects SQL dialect from syntax patterns
  - `MybatisXmlFormattingProvider`: VS Code DocumentFormattingEditProvider
    - Implements `provideDocumentFormattingEdits()` interface
    - Detects MyBatis mapper XML files by namespace attribute
    - Applies formatting only to statement tags
    - Preserves XML structure and attributes

- **Dynamic Configuration**:
  - Configuration changes take effect immediately without extension reload
  - Listens to `onDidChangeConfiguration` events
  - Dynamically registers/unregisters formatter provider
  - Shows user notification on state change

### Performance

- **Efficient Processing**: Fast regex-based extraction and replacement
- **Error Handling**: Returns original content if formatting fails (graceful degradation)
- **All Tests Pass**: 42 formatter unit tests + 201 existing tests = 243 total tests passing

### Example

**Before Formatting:**
```xml
<update id="updateById">
    UPDATE `user` SET `name` = #{name}, age = #{age}, update_time = #{updateTime}, version = version + 1 WHERE id = #{id} AND version = #{version}
</update>
```

**After Formatting (IDEA Style):**
```xml
<update id="updateById">
    UPDATE `user`
    SET
      `name` = #{name},
      age = #{age},
      update_time = #{updateTime},
      version = version + 1
    WHERE
      id = #{id}
      AND version = #{version}
</update>
```

## [0.3.1] - 2025-11-12

### Added

- ✨ **Custom Template Path Support**: Users can now specify custom EJS template files for code generation
  - New configuration options for custom template paths:
    - `mybatis-boost.generator.template-path.entity`: Custom template for entity generation
    - `mybatis-boost.generator.template-path.mapper`: Custom template for mapper interface generation
    - `mybatis-boost.generator.template-path.mapper-xml`: Custom template for mapper XML generation
    - `mybatis-boost.generator.template-path.service`: Custom template for service class generation
  - All template paths default to empty string, which uses built-in templates
  - If custom path is provided, it overrides the default template
  - New "Custom Template Paths" section in generator settings UI
  - Full support for both project-level and global-level template configurations

### Technical Details

- Updated `SettingsConfig` interface to include 4 new template path fields
- Modified `GeneratorViewProvider._getSettings()` to load template paths from configuration
- Modified `GeneratorViewProvider._handleSaveSettings()` to persist template paths
- Enhanced `GeneratorViewProvider._handlePreview()` to use custom templates when generating code
- Added 4 comprehensive unit tests for custom template path functionality
- All 114 unit tests pass successfully

### Benefits

- **Flexibility**: Teams can customize code generation templates to match their coding standards
- **Reusability**: Custom templates can be shared across team members via project settings
- **Backward Compatibility**: Empty template paths automatically fall back to built-in templates
- **No Breaking Changes**: Existing users continue to use default templates without any configuration

## [0.3.0] - 2025-11-11

### Added

- ✨ **MyBatis SQL Console Interceptor**: Real-time SQL logging and export functionality
  - Automatically intercepts MyBatis debug logs from console output
  - Supports multiple log formats: Logback, Log4j, Log4j2, java.util.logging
  - Smart log parser extracts preparing statements, parameters, and execution results
  - Thread-based session tracking for matching SQL statements with their parameters
  - Converts MyBatis parameter placeholders (`?`) to actual values
  - **SQL Export**: Export composed SQL to clipboard or file for direct database execution
  - Dedicated output channel: "MyBatis SQL Output" for viewing all intercepted SQL
  - Support for all statement types: `SELECT`, `INSERT`, `UPDATE`, `DELETE`
  - Shows execution time and affected rows (for DML operations)

- 🎯 **Multi-Database Support**: Intelligent database dialect detection and conversion
  - Auto-detects database type from SQL syntax patterns
  - Supported databases: **MySQL**, **PostgreSQL**, **Oracle**, **SQL Server**
  - Database-specific SQL syntax conversion:
    - **MySQL**: Backtick identifiers, `LIMIT` syntax
    - **PostgreSQL**: Double-quote identifiers, `LIMIT/OFFSET` syntax
    - **Oracle**: Double-quote identifiers, `ROWNUM` pagination
    - **SQL Server**: Bracket identifiers, `TOP/OFFSET FETCH` syntax
  - Proper handling of string literals, date/time values, and NULL parameters

- ⚙️ **Configuration Options** (`mybatis-boost.console.*`):
  - `enabled` (default: `true`): Enable/disable SQL console interceptor
  - `autoDetectDatabase` (default: `true`): Automatically detect database type from SQL
  - `defaultDatabase` (default: `mysql`): Default database when auto-detection fails
  - `showExecutionTime` (default: `true`): Show SQL execution time in output
  - `sessionTimeout` (default: `5000`ms): Timeout for cleaning up incomplete log sessions
  - `formatSql` (default: `true`): Format SQL output for better readability

### Technical Details

- **Architecture Components**:
  - `ConsoleInterceptor`: Debug console output interceptor
  - `DebugTrackerFactory`: Manages debug session tracking
  - `LogParser`: Parses MyBatis log entries (preparing, parameters, total/updates)
  - `ParameterParser`: Extracts parameter types and values
  - `ThreadSessionManager`: Manages SQL sessions by thread ID for multi-threaded apps
  - `SqlConverter`: Converts parametrized SQL to executable SQL
  - `DatabaseDialect`: Database-specific SQL syntax handling
  - `SqlOutputChannel`: Dedicated VS Code output channel for SQL display

- **Log Format Support**:
  - Flexible pattern matching for various logging frameworks
  - Extracts thread information for accurate session tracking
  - Handles multi-line SQL statements
  - Supports custom log formats and patterns

- **Session Management**:
  - Thread-based session tracking prevents SQL/parameter mismatches
  - Automatic session cleanup after timeout (default: 5 seconds)
  - Handles concurrent requests in multi-threaded environments

### Performance

- Lightweight console interception with minimal overhead
- Session-based caching reduces redundant parsing
- Automatic cleanup of expired sessions prevents memory leaks

## [0.2.2] - 2025-11-10

### Added

- ✨ **Project-Level Configuration Support**: Generator settings can now be saved at project or global level
  - New configuration scope selector in settings modal (Project/Global)
  - Project settings saved to `.vscode/settings.json` for workspace isolation
  - Global settings serve as defaults for projects without local configuration
  - Intelligent default selection based on existing configuration
  - Automatic fallback to global when workspace is not available
  - Each project can have independent generator configurations
  - Prevents configuration conflicts between different projects

### Technical Details

- Added `_getConfigurationScope()` method to detect current configuration source
- Modified `_handleSaveSettings()` to support both `ConfigurationTarget.Workspace` and `ConfigurationTarget.Global`
- Enhanced `_handleLoadSettings()` to return configuration scope information
- Added 6 comprehensive unit tests for configuration scope management
- All configuration reads follow VS Code's priority: Project > Global > Default

## [0.2.0] - 2025-11-09

### Added

- ✨ **MyBatis Code Generator WebView**: Interactive UI panel for generating MyBatis code from DDL SQL statements
  - Generate complete MyBatis boilerplate code (Entity, Mapper interface, XML mapping file, Service class)
  - Support for MySQL, PostgreSQL, and Oracle DDL parsing
  - Rich configuration options:
    - `mybatis-boost.generator.basePackage`: Base package for generated code (e.g., `com.example.mybatis`)
    - `mybatis-boost.generator.author`: Author name for code comments
    - `mybatis-boost.generator.entitySuffix`: Entity class suffix (default: `PO`)
    - `mybatis-boost.generator.mapperSuffix`: Mapper interface suffix (default: `Mapper`)
    - `mybatis-boost.generator.serviceSuffix`: Service class suffix (default: `Service`)
    - `mybatis-boost.generator.datetime`: DateTime type mapping (`Date` | `LocalDateTime` | `Instant`)
    - `mybatis-boost.generator.useLombok`: Enable Lombok annotations (`@Data`, `@Getter`, `@Setter`)
    - `mybatis-boost.generator.useSwagger`: Enable Swagger 2 annotations (`@ApiModel`, `@ApiModelProperty`)
    - `mybatis-boost.generator.useSwaggerV3`: Enable Swagger 3 (OpenAPI) annotations
  - Preview generated code before exporting
  - One-click export to appropriate directory structure
  - Generation history tracking with SQL and file previews
  - Support for table and column comments from DDL

- ✨ **Cursor IDE MCP Integration**: Model Context Protocol support for AI-powered code generation
  - Automatic IDE detection (VS Code vs Cursor)
  - Configuration option `mybatis-boost.mcp.enable` to enable/disable MCP features (default: `true`)
  - Dynamic enable/disable without extension restart
  - For VS Code: Uses Language Model Tools API (`vscode.lm.registerTool`)
  - For Cursor IDE: Uses MCP Extension API with stdio server
  - Four MCP tools available:
    1. `mybatis_parse_sql_and_generate`: Parse DDL and generate code (in-memory preview)
    2. `mybatis_export_generated_files`: Export generated files to filesystem
    3. `mybatis_query_generation_history`: Query generation history with previews
    4. `mybatis_parse_and_export`: Combined parse and export in one operation
  - Standalone stdio MCP server for Cursor IDE (`dist/mcp/stdio/server.js`)
  - Inherits all configuration from `mybatis-boost.generator.*` settings

### Fixed

- 🐛 **JSON-RPC Protocol Compliance**: Fixed stdio MCP server response format for Cursor IDE
  - Enforce strict `id` field type (`string | number`, never `null`) in all responses
  - Use sentinel value `-1` for parse errors where request id is unavailable
  - Proper handling of JSON-RPC notifications (requests without id)
  - Fixes Zod validation error: "Expected number, received null"

### Technical Details

- Core service layer abstraction (`GeneratorService`, `FileExportService`, `HistoryService`)
- Dual MCP transport support (Language Model Tools + stdio)
- Environment variable-based configuration for stdio server
- File system-based history storage for standalone server
- esbuild bundling for both extension and stdio server
- Comprehensive unit tests for all new services

## [0.1.4] - 2025-01-07

### Performance Improvements
- ⚡ **ParameterValidator Debouncing**: Added 500ms debounce to XML text change validation to eliminate lag during rapid typing
  - Validation now triggers only after user stops typing
  - Immediate validation on file save to ensure accuracy
  - Significantly improved editing experience in large XML files

- ⚡ **LRU Field Cache**: Implemented intelligent caching for Java class field lookups with 10x performance boost
  - Added 200-entry LRU cache for `parameterType` class fields
  - Cache hit rate >90% in typical projects
  - Reduced validation time from 2000ms to ~210ms for files with multiple statements using same `parameterType`
  - Smart cache invalidation when Java files are modified
  - Automatic cache of "not found" results to prevent repeated searches

- ⚡ **Optimized FileMapper**: Removed unnecessary debouncing from file watchers
  - Immediate cache updates on file changes for better responsiveness
  - Prevents stale cache issues that could trigger expensive workspace scans
  - Faster CodeLens and decorator updates

### Technical Details
- Added `FieldCache` class with LRU eviction policy
- Implemented `getClassNameFromPath()` for smart cache invalidation
- Support for standard Java source roots (`src/main/java`, `src/test/java`, etc.)
- Fallback support for non-standard project structures

### Impact
- 10x faster parameter validation in files with repeated `parameterType`
- Smooth typing experience with no perceivable lag
- Lower CPU usage during active editing
- Better performance in large projects (5000+ Java files)

## [0.1.0] - Initial Release

### Added
- ✨ **10 types of Go-to-Definition navigation** (F12/Ctrl+Click):
  1. Java interface name → XML `<mapper>` tag
  2. Java method name → XML SQL statement
  3. XML namespace attribute → Java interface
  4. XML statement ID → Java method
  5. Java class references in XML → Java class definition
  6. `<include refid>` → `<sql id>` fragment definition
  7. `<sql id>` → All `<include>` references (shows all usages)
  8. `<result property>` → Java class field definition
  9. `resultMap` reference ↔ `<resultMap>` definition (bidirectional)
  10. XML parameters (`#{paramName}`, `${paramName}`) → Java field or `@Param` annotation

- ✨ **SQL Composition and Hover Preview**: Complete SQL preview with automatic `<include>` resolution
  - **Hover on XML statement IDs**: See complete composed SQL when hovering over statement `id` attributes
  - **Hover on Java mapper methods**: See complete composed SQL when hovering over method names
  - **Automatic `<include>` resolution**: Recursively resolves all `<include refid="xxx">` references
  - **Nested includes support**: Handles SQL fragments containing other includes
  - **Circular reference detection**: Prevents infinite loops with helpful error messages
  - **Missing fragment handling**: Shows clear "Fragment not found" messages
  - **All statement types**: Works with `<select>`, `<insert>`, `<update>`, `<delete>`
  - **Dynamic SQL preserved**: Keeps MyBatis tags (`<if>`, `<where>`, `<trim>`, etc.) for context
  - **Non-invasive UI**: Uses hover tooltips, no CodeLens or decorations
  - **Real-time composition**: Composes SQL on-demand with no performance impact

- ✨ **Parameter Validation**: Real-time validation of `#{param}` and `${param}` references in XML mapper files
  - Validates against `parameterType` class fields
  - Validates against method parameters with `@Param` annotations
  - Validates against local variables from dynamic SQL tags (`foreach`, `bind`)
  - Shows error diagnostics (red underlines) for undefined parameters with helpful error messages
  - Supports nested properties (e.g., `#{user.name}` validates base object `user`)
  - Works across `<select>`, `<insert>`, `<update>`, `<delete>` statements
  - Automatic validation on file open, change, and save

- ✨ **Flexible Navigation Modes**: Choose between CodeLens or DefinitionProvider
  - **CodeLens Mode** (default, recommended): Non-invasive, preserves native Java F12 behavior
  - **DefinitionProvider Mode** (optional): Direct F12 navigation to XML statements
  - Toggle via `mybatis-boost.useDefinitionProvider` setting
  - Changes take effect immediately without restart

- ✨ **CodeLens Provider**: Smart clickable navigation links
  - Shows "jumpToXml" above Java mapper interfaces and methods
  - Automatically hides for methods with SQL annotations (`@Select`, `@Insert`, etc.)
  - Only shows when corresponding XML statements exist
  - Supports multi-line method declarations and generic types

- ✨ **Manual Jump Command**: `mybatis-boost.jumpToXml` command
  - Automatically detects context: interface name vs method name
  - Jump to mapper namespace or specific statement based on cursor position
  - Can be invoked via command palette or CodeLens

- ✨ **Enhanced Parsers**: 4 specialized parsers
  - `javaParser.ts`: Method parameters, `@Param` annotations, return types
  - `javaFieldParser.ts`: Field extraction from Java classes
  - `xmlParser.ts`: Multi-line tags, precise position tracking
  - `parameterParser.ts`: Parameter references, local variables, nested properties

- ✨ **Visual binding indicators** - gutter icons show Java methods ↔ XML statement bindings
- ✨ **LRU cache** with configurable size (default: 5000 entries)
- ✨ **Automatic cache invalidation** on file changes
- ✨ **File system watchers** for incremental updates
- ✨ **Smart MyBatis mapper detection** (content-based, not just filename)
- ✨ **5-tier intelligent XML file matching strategy**
- ✨ **Custom XML directories support** (Priority 1 in matching)
- ✨ **Multi-line tag parsing support**
- ✨ **Configurable settings**
