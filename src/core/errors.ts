/** An error whose message is written for the user and can be shown as it is. */
export class RecorderError extends Error {
  override name = "RecorderError";
}

export function fail(message: string): never {
  throw new RecorderError(message);
}
