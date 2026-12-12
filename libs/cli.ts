/**
 * error carrying a user facing cli message, printed without a stack
 */
export class CliError extends Error {}

/**
 * throws a CliError with the script usage block appended
 *
 * @param message - what went wrong
 * @param helpMessage - the script usage block
 */
export function fail(message: string, helpMessage: string): never {
  throw new CliError(`${message}\n${helpMessage}`);
}

/**
 * runs a cli main, exits with its code, prints CliError messages without a
 * stack and rethrows anything else
 *
 * @param main - the script main returning the exit code
 */
export async function runCli(main: () => Promise<number>): Promise<never> {
  try {
    process.exit(await main());
  } catch (error) {
    if (error instanceof CliError) {
      console.error(error.message);

      process.exit(1);
    }

    throw error;
  }
}
