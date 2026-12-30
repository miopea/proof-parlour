// Names of the two kinds of connection for the project on screen. Studio shows one project at
// a time, and it sets both when the project or the saved settings change. The key identifies
// the reporting tool in saved records and never changes with a name.
export const tool = {
  key: 'team-reports',
  base: 'Issue Reporting',
  name: 'Issue Reporting',
  // The longest report text the tool accepts, attribution included.
  textLimit: 500,
}
export const tasks = { name: 'Swarm' }
