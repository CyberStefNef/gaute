export class QueueError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly rejectedOperationIds: string[] = [],
  ) {
    super(message);
  }
}
