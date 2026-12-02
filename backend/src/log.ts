const ts = () => new Date().toISOString();

function fmt(args: unknown[]): string {
  return args
    .map((a) => (a instanceof Error ? `${a.message}${a.stack ? `\n${a.stack}` : ''}` : typeof a === 'string' ? a : JSON.stringify(a)))
    .join(' ');
}

export const log = {
  info: (...a: unknown[]) => console.log(`${ts()} INFO  ${fmt(a)}`),
  warn: (...a: unknown[]) => console.warn(`${ts()} WARN  ${fmt(a)}`),
  error: (...a: unknown[]) => console.error(`${ts()} ERROR ${fmt(a)}`),
};

/** An error whose message is safe to show to end users. */
export class UserError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
