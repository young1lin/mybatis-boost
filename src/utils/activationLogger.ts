/**
 * Minimal sink implemented by VS Code's OutputChannel.
 * Kept structural so activation tracing can be unit-tested without loading VS Code.
 */
export interface ActivationLogOutput {
    appendLine(value: string): void;
    show(preserveFocus?: boolean): void;
}

export interface ActivationStageOptions {
    /** Reveal the Output channel when this stage fails. Defaults to true. */
    revealOnFailure?: boolean;
}

type Clock = () => number;

/**
 * Writes deterministic stage boundaries for diagnosing extension activation.
 * It deliberately rethrows the original error so instrumentation cannot mask it.
 */
export class ActivationLogger {
    constructor(
        private readonly output: ActivationLogOutput,
        private readonly clock: Clock = Date.now
    ) {}

    public info(message: string): void {
        this.output.appendLine(`[activation-diagnostic] ${message}`);
    }

    public async runStage<T>(
        name: string,
        operation: () => T | Promise<T>,
        options: ActivationStageOptions = {}
    ): Promise<T> {
        const startedAt = this.clock();
        this.info(`START ${name}`);

        try {
            const result = await operation();
            this.info(`OK ${name} (${this.elapsedSince(startedAt)} ms)`);
            return result;
        } catch (error) {
            this.info(`FAILED ${name} (${this.elapsedSince(startedAt)} ms)`);
            this.output.appendLine(formatActivationError(error));
            if (options.revealOnFailure !== false) {
                this.output.show(true);
            }
            throw error;
        }
    }

    public continuingAfterNonFatalFailure(name: string): void {
        this.info(`CONTINUE ${name} failure is non-fatal`);
    }

    private elapsedSince(startedAt: number): number {
        return Math.max(0, this.clock() - startedAt);
    }
}

export function formatActivationError(error: unknown): string {
    if (error instanceof Error) {
        return error.stack || `${error.name}: ${error.message}`;
    }
    if (typeof error === 'string') {
        return error;
    }

    try {
        const serialized = JSON.stringify(error);
        return serialized === undefined ? String(error) : serialized;
    } catch {
        return String(error);
    }
}
