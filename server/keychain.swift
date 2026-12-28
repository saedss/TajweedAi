// Mac-only companion to local-settings.ts. No secrets in arguments or diagnostics.
import Foundation
import Security
import Darwin

private struct Request: Decodable {
    let operation: String
    let testID: UUID?
}

private struct Settings: Codable {
    var nabr: String?
    var openai: String?
    let privacy: Bool
}

private enum Failure: Error { case invalid, unavailable }

// Reject accidental invocation with a terminal or redirected file. Node's child
// stdio uses socket pairs on Darwin. Only the read operation has output.
private func isPipe(_ descriptor: Int32) -> Bool {
    var info = stat()
    guard fstat(descriptor, &info) == 0 else { return false }
    let kind = info.st_mode & S_IFMT
    return kind == S_IFSOCK || kind == S_IFIFO
}

private func main() throws {
    guard CommandLine.arguments.count == 1, isPipe(STDIN_FILENO), isPipe(STDOUT_FILENO)
    else { throw Failure.invalid }
    let input = FileHandle.standardInput.readDataToEndOfFile()
    guard input.count <= 16384 else { throw Failure.invalid }
    let request = try JSONDecoder().decode(Request.self, from: input)
    // Test traffic uses a distinct, randomly scoped service. Production code
    // never accepts an item name or keychain selector from the network.
    let service = request.testID.map { "com.saedss.TajweedAi.fixture." + $0.uuidString }
        ?? "com.saedss.TajweedAi.local.v1"
    let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecAttrAccount as String: "providers"
    ]

    switch request.operation {
    case "read":
        var lookup = query
        lookup[kSecReturnData as String] = true
        lookup[kSecMatchLimit as String] = kSecMatchLimitOne
        var value: CFTypeRef?
        let status = SecItemCopyMatching(lookup as CFDictionary, &value)
        if status == errSecItemNotFound {
            FileHandle.standardOutput.write(Data("{\"privacy\":false}".utf8))
            return
        }
        guard status == errSecSuccess, let data = value as? Data, data.count <= 16384
        else { throw Failure.unavailable }
        _ = try JSONDecoder().decode(Settings.self, from: data)
        FileHandle.standardOutput.write(data)
    case "write":
        let settings = try JSONDecoder().decode(Settings.self, from: input)
        let data = try JSONEncoder().encode(settings)
        let update: [String: Any] = [kSecValueData as String: data]
        var status = SecItemUpdate(query as CFDictionary, update as CFDictionary)
        if status == errSecItemNotFound {
            var item = query
            item[kSecValueData as String] = data
            item[kSecAttrLabel as String] = service
            status = SecItemAdd(item as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw Failure.unavailable }
    case "delete":
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure.unavailable }
    default:
        throw Failure.invalid
    }
}

do { try main() } catch { exit(1) }
