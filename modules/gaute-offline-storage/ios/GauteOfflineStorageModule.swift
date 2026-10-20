import ExpoModulesCore
import Foundation

public final class GauteOfflineStorageModule: Module {
  public func definition() -> ModuleDefinition {
    Name("GauteOfflineStorage")

    // Expo FileSystem does not expose isExcludedFromBackup. Apply the native
    // directory policy before reading/downloading maps, without changing the
    // backup policy for plans, settings, or the rest of Documents.
    AsyncFunction("prepareDirectory") {
      let manager = FileManager.default
      var directory = try manager.url(
        for: .documentDirectory,
        in: .userDomainMask,
        appropriateFor: nil,
        create: true
      ).appendingPathComponent("offline-maps", isDirectory: true)
      try manager.createDirectory(at: directory, withIntermediateDirectories: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try directory.setResourceValues(values)
    }
  }
}
