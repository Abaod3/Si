const fs = require('fs');
const path = require('path');
const logsDir = path.join(__dirname, '..', 'logs');
const logFile = path.join(logsDir, 'errors.log');
fs.mkdirSync(logsDir, { recursive: true });
function write(level, message) {
  const line = `[${new Date().toISOString()}] ${level}: ${message}\n`;
  try { fs.appendFileSync(logFile, line, 'utf8'); } catch (_) {}
  if (level === 'ERROR') console.error(line.trim());
}
module.exports = { error: message => write('ERROR', message), warn: message => write('WARN', message), info: message => write('INFO', message) };
