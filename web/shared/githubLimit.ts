/** What a person is told while GitHub answers nobody on this account, in place of its raw error. */
export const limitText = (until: number) => `GitHub limit reached, back at ${new Date(until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
/** The same over a panel's older answer, also once the limit has ended and it was not run since. */
export const limitNote = (until: number, now: number) => (until > now ? limitText(until) : 'The last run met GitHub\'s limit, which is over: refresh it')
