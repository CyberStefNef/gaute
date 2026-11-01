// Machine evidence from Node's actual test events, alongside its human reporter.
export default async function* readinessEvents(events) {
  for await (const { type, data } of events) {
    if (type === 'test:pass' || type === 'test:fail')
      yield (
        JSON.stringify({
          type,
          file: data.file,
          name: data.name,
          skip: data.skip,
          todo: data.todo,
          kind: data.details?.type,
        }) + '\n'
      );
    if (type === 'test:summary' && !data.file)
      yield JSON.stringify({ type, success: data.success, counts: data.counts }) + '\n';
  }
}
