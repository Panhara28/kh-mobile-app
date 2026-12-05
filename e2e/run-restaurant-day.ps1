# The whole day of a small restaurant on a real phone, from an empty app: wipe, register "Test Restaurant", setup,
# menu, open the shift, an order at T-01, cash payment, close the shift, check the reports.
# ERASES the app's data on the phone: run it only on a test phone. Needs Expo running (npx expo start).
. "$PSScriptRoot\env.ps1"
adb reverse tcp:8081 tcp:8081 | Out-Null
$d = "$PSScriptRoot\flows\restaurant-day"
maestro test --test-output-dir "$PSScriptRoot\out\day" `
  -e APP_ID=host.exp.exponent -e LINK_BASE=exp://127.0.0.1:8081/--/ `
  "$d\day.yaml"
