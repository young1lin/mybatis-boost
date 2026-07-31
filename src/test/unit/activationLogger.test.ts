import * as assert from 'assert';
import {
    ActivationLogger,
    ActivationLogOutput,
    formatActivationError
} from '../../utils/activationLogger';

class FakeOutput implements ActivationLogOutput {
    public readonly lines: string[] = [];
    public readonly showCalls: Array<boolean | undefined> = [];

    appendLine(value: string): void {
        this.lines.push(value);
    }

    show(preserveFocus?: boolean): void {
        this.showCalls.push(preserveFocus);
    }
}

describe('ActivationLogger', () => {
    it('logs successful stage boundaries and elapsed time', async () => {
        const output = new FakeOutput();
        const times = [100, 125];
        const logger = new ActivationLogger(output, () => times.shift()!);

        const result = await logger.runStage('example', () => 'value');

        assert.strictEqual(result, 'value');
        assert.deepStrictEqual(output.lines, [
            '[activation-diagnostic] START example',
            '[activation-diagnostic] OK example (25 ms)'
        ]);
        assert.deepStrictEqual(output.showCalls, []);
    });

    it('logs a stack, reveals the channel, and rethrows the original error', async () => {
        const output = new FakeOutput();
        const times = [200, 207];
        const logger = new ActivationLogger(output, () => times.shift()!);
        const failure = new Error('activation exploded');
        let thrown: unknown;

        try {
            await logger.runStage('dangerous stage', () => {
                throw failure;
            });
        } catch (error) {
            thrown = error;
        }

        assert.strictEqual(thrown, failure);
        assert.strictEqual(output.lines[0], '[activation-diagnostic] START dangerous stage');
        assert.strictEqual(output.lines[1], '[activation-diagnostic] FAILED dangerous stage (7 ms)');
        assert.ok(output.lines[2].includes('Error: activation exploded'));
        assert.deepStrictEqual(output.showCalls, [true]);
    });

    it('can keep a known non-fatal failure from revealing the channel', async () => {
        const output = new FakeOutput();
        const times = [300, 301];
        const logger = new ActivationLogger(output, () => times.shift()!);

        await assert.rejects(
            logger.runStage(
                'optional stage',
                () => Promise.reject('optional failure'),
                { revealOnFailure: false }
            )
        );

        assert.deepStrictEqual(output.showCalls, []);
        assert.strictEqual(output.lines[2], 'optional failure');
    });

    it('formats non-Error thrown values without throwing', () => {
        const circular: { self?: unknown } = {};
        circular.self = circular;

        assert.strictEqual(formatActivationError('plain failure'), 'plain failure');
        assert.strictEqual(formatActivationError({ code: 42 }), '{"code":42}');
        assert.strictEqual(formatActivationError(circular), '[object Object]');
    });
});
