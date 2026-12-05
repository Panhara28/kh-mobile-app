/*
 * Node's `net` for the kh-pos code on the phone (core/lib/printing/network-printer.ts: raw "port 9100" printing),
 * over react-native-tcp-socket. Only what that code uses: new Socket(), setTimeout, connect(port, host, cb),
 * end(data, cb), destroy(), connect({ host, port }) and the connect / timeout / error events.
 * Needs a development build or the APK: Expo Go has no TCP module, and there `connect` fails with an error.
 */
const { hasTcp } = require('../printing/tcp');

// Expo Go has the library's JavaScript but not its native part: treat that as no TCP at all
let TcpSocket = null;
if (hasTcp()) {
  try {
    TcpSocket = require('react-native-tcp-socket');
  } catch {
    TcpSocket = null;
  }
}

const NO_TCP = 'Printing to a network printer needs the installed app (not Expo Go)';

class Socket {
  constructor() {
    this.inner = TcpSocket ? new TcpSocket.Socket() : null;
    this.handlers = [];
    this.timeoutMs = 0;
  }

  once(event, fn) {
    if (this.inner) this.inner.once(event, fn);
    else this.handlers.push([event, fn]);
    return this;
  }

  on(event, fn) {
    if (this.inner) this.inner.on(event, fn);
    else this.handlers.push([event, fn]);
    return this;
  }

  setTimeout(ms) {
    this.timeoutMs = ms;
    if (this.inner) this.inner.setTimeout(ms);
    return this;
  }

  connect(port, host, cb) {
    if (typeof port === 'object') {
      cb = host;
      host = port.host;
      port = port.port;
    }
    if (!this.inner) {
      setTimeout(() => this.handlers.filter(([e]) => e === 'error').forEach(([, fn]) => fn(new Error(NO_TCP))), 0);
      return this;
    }
    this.inner.connect({ port: Number(port), host }, cb);
    return this;
  }

  /** Node's end(data, cb): send data, then close; cb once the data was written. */
  end(data, cb) {
    if (!this.inner) return this;
    if (data == null) {
      this.inner.end();
      return this;
    }
    this.inner.write(data, undefined, (err) => {
      this.inner.end();
      if (cb) cb(err);
    });
    return this;
  }

  destroy() {
    if (this.inner) this.inner.destroy();
    return this;
  }
}

function connect(options, cb) {
  const s = new Socket();
  if (cb) s.once('connect', cb);
  return s.connect(options.port, options.host);
}

module.exports = { Socket, connect, createConnection: connect, default: { Socket, connect, createConnection: connect } };
