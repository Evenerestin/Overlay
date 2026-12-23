import { is } from '@electron-toolkit/utils'
import log from 'electron-log/main'

log.initialize()
log.transports.file.level = 'info'
log.transports.console.level = is.dev ? 'debug' : 'info'

// Writes uncaught exceptions/rejections to the log file instead of only
// stderr, so a user's bug report can include out/logs/main.log. No dialog —
// this is a background tray utility, not a foreground app a crash dialog
// makes sense for.
log.errorHandler.startCatching({ showDialog: false })

export default log
