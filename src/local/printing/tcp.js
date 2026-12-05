/** Whether this app can open network connections to printers: the installed app (APK) can, Expo Go cannot. */
function hasTcp() {
  try {
    return !!require('react-native').NativeModules.TcpSockets;
  } catch {
    return false;
  }
}

module.exports = { hasTcp };
