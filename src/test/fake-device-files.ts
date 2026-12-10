import type * as DocumentPicker from 'expo-document-picker';
import type * as FileSystem from 'expo-file-system';
import type * as LegacyFileSystem from 'expo-file-system/legacy';
import type * as Sharing from 'expo-sharing';

type Shared = { uri: string; text: string; mimeType?: string };

/** The share sheet stays open until this promise settles. */
let sharingHeld: Promise<void> | undefined;

/**
 * The files, the document picker and the share sheet of the phone, for a Jest test file. Replace
 * the Expo modules with the stand-ins below, then call `deviceFiles.reset()` before each test.
 */
export const deviceFiles = {
  /** The text of each file that the app wrote or can read, by URI. */
  files: new Map<string, string>(),
  /** The URI of each write, in order. */
  writes: [] as string[],
  /** The document that the picker returns on each call, or `null` when the user cancels. */
  picked: null as { uri: string; name: string } | null,
  /** The files that the app opened in the share sheet, in order. */
  shared: [] as Shared[],
  /** Whether the user allows the app to write to the folder that they choose. */
  folderAllowed: true,
  /** Puts a file on the phone that the picker returns on each call. */
  pick(name: string, text: string) {
    const uri = `content://documents/${name}`;
    deviceFiles.files.set(uri, text);
    deviceFiles.picked = { uri, name };
  },
  /** Keeps the share sheet open until `release()`. */
  holdSharing() {
    const gate = Promise.withResolvers<void>();
    sharingHeld = gate.promise;
    return { release: () => gate.resolve() };
  },
  reset() {
    deviceFiles.files = new Map();
    deviceFiles.writes = [];
    deviceFiles.picked = null;
    deviceFiles.shared = [];
    deviceFiles.folderAllowed = true;
    sharingHeld = undefined;
  },
};

function read(uri: string) {
  const text = deviceFiles.files.get(uri);
  if (text === undefined) throw new Error(`No file at ${uri}`);
  return text;
}

export const documentPickerStandIn = {
  getDocumentAsync: async () =>
    deviceFiles.picked
      ? {
          canceled: false,
          assets: [{ ...deviceFiles.picked, lastModified: 0 }],
        }
      : { canceled: true, assets: null },
} as unknown as typeof DocumentPicker;

export const fileSystemStandIn = {
  File: class {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    async text() {
      return read(this.uri);
    }
  },
} as unknown as typeof FileSystem;

const folderUri = 'content://downloads';
export const legacyFileSystemStandIn = {
  cacheDirectory: 'file:///cache/',
  writeAsStringAsync: async (uri: string, text: string) => {
    deviceFiles.writes.push(uri);
    deviceFiles.files.set(uri, text);
  },
  StorageAccessFramework: {
    requestDirectoryPermissionsAsync: async () =>
      deviceFiles.folderAllowed ? { granted: true, directoryUri: folderUri } : { granted: false },
    createFileAsync: async (directory: string, name: string) => `${directory}/${name}`,
  },
} as unknown as typeof LegacyFileSystem;

export const sharingStandIn = {
  isAvailableAsync: async () => true,
  shareAsync: async (uri: string, options?: { mimeType?: string }) => {
    deviceFiles.shared.push({ uri, text: read(uri), mimeType: options?.mimeType });
    await sharingHeld;
  },
} as unknown as typeof Sharing;
