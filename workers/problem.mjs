// Say which entry to correct without repeating what was entered.
function entry(issue) {
  const path = [...issue.path]
  // Follow the closest alternative when a field accepts several forms.
  while (issue.code === 'invalid_union' && issue.errors?.length) {
    const [next] = issue.errors
      .filter((x) => x.length)
      .sort((a, b) => a.length - b.length)
    if (!next) break
    issue = next[0]
    path.push(...issue.path)
  }
  const field = path.reduce(
    (s, k) =>
      typeof k === 'number' ? s + '[' + k + ']' : s ? s + '.' + k : String(k),
    '',
  )
  if (issue.code === 'invalid_union' && issue.discriminator)
    return (
      'Unknown or missing ' +
      issue.discriminator +
      (issue.options ? '. Use one of: ' + issue.options.join(', ') : '')
    )
  if (issue.code === 'unrecognized_keys')
    return (
      'Remove unknown fields' +
      (field ? ' from ' + field : '') +
      ': ' +
      issue.keys.join(', ')
    )
  if (issue.code === 'invalid_format' && issue.pattern)
    return (
      (field || 'Input') +
      ': unsupported characters or format. Accepted pattern ' +
      issue.pattern
    )
  return (field || 'Input') + ': ' + issue.message
}
export function problem(e) {
  if (e?.name === 'ZodError') return e.issues.slice(0, 3).map(entry).join('\n')
  if (e?.name === 'YAMLParseError')
    return (
      'The file is not valid YAML' +
      (e.linePos?.[0] ? ' at line ' + e.linePos[0].line : '') +
      '. Check its indentation and quotes.'
    )
  if (e?.name === 'SyntaxError')
    return 'The input is not valid JSON. Check quotes, commas and brackets.'
  if (e?.code?.startsWith?.('ERR_SQLITE'))
    return 'Record unavailable or already saved'
  return ''
}
// Only fixed messages from this codebase may reach a browser. System and
// child process errors can carry paths or private output.
export const safeReason = (e) =>
  problem(e) ||
  (e?.name === 'Error' &&
  e.code === undefined &&
  e.status === undefined &&
  e.message?.length <= 200
    ? e.message
    : '')
