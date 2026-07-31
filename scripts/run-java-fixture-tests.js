/* Runs the Java/MyBatis-Plus runtime gate via Maven. Skips gracefully
   (exit 0) when JDK/Maven are unavailable OR the JDK is older than the
   required version, so `pnpm test` stays green on machines/CI without a
   matching Java toolchain. */
const { spawnSync } = require('child_process');
const path = require('path');

const POM = path.join(
    'src', 'test', 'fixtures', 'java-project', 'integration-test', 'pom.xml'
);
// Keep in sync with integration-test/pom.xml <java.version>.
const REQUIRED_JAVA_MAJOR = 21;

function available(cmd, flag) {
    const r = spawnSync(cmd, [flag], { shell: true });
    return r.status === 0;
}

/** Returns the Java major version (8, 11, 17, 21, ...), or null if unavailable. */
function javaMajorVersion() {
    const r = spawnSync('java', ['-version'], { shell: true });
    if (r.status !== 0) {
        return null;
    }
    const out = `${r.stderr || ''}\n${r.stdout || ''}`;
    // Matches: `version "21.0.9"` / `version "1.8.0_291"` / `version "17.0.1"`.
    const m = out.match(/version "(\d+)(?:\.(\d+))?/);
    if (!m) {
        return null;
    }
    // Legacy 1.x scheme (1.8 -> 8).
    return m[1] === '1' ? parseInt(m[2], 10) : parseInt(m[1], 10);
}

if (!available('mvn', '-version')) {
    console.log('[test:java-fixture] Maven not found on PATH — skipping Java/MP runtime gate.');
    process.exit(0);
}

const javaMajor = javaMajorVersion();
if (javaMajor === null) {
    console.log('[test:java-fixture] JDK not found on PATH — skipping Java/MP runtime gate.');
    process.exit(0);
}
if (javaMajor < REQUIRED_JAVA_MAJOR) {
    console.log(
        `[test:java-fixture] JDK ${javaMajor} found (requires ${REQUIRED_JAVA_MAJOR}+) — skipping Java/MP runtime gate.`
    );
    process.exit(0);
}

console.log(`[test:java-fixture] JDK ${javaMajor} detected. Running mvn -f <integration-test>/pom.xml test ...`);
const result = spawnSync('mvn', ['-f', POM, 'test'], { stdio: 'inherit', shell: true });
process.exit(result.status ?? 1);
