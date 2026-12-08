const { spawn } = require('child_process');

function startProcess(name, command, args) {
  const proc = spawn(command, args, {
    stdio: 'inherit',
    shell: true,
  });

  proc.on('exit', (code) => {
    if (code !== 0 && code !== null) {
      console.error(`[${name}] exited with code ${code}`);
    }
  });

  return proc;
}

const server = startProcess('server', 'npm', ['--prefix', 'server', 'run', 'dev']);
const client = startProcess('client', 'npm', ['--prefix', 'client', 'run', 'dev']);

function shutdown() {
  server.kill();
  client.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
