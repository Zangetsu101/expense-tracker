import { DriveError, type DriveFolder, type GoogleAccount } from '@/lib/drive-backups';
import type * as GoogleDrive from '@/lib/google-drive';
import type * as GoogleSignIn from '@/lib/google-sign-in';

type DriveFile = {
  account: string;
  folderId: string;
  json: string;
  createdAt: number;
  transactions: number;
  size: number;
};

/** An in-memory Drive. Each account has its own folders, as `drive.file` access does. */
export function fakeDrive(clock: () => number = Date.now) {
  const files = new Map<string, DriveFile>();
  const folders = new Map<string, string>();
  let serial = 0;
  let account = '';
  const deleted: string[] = [];
  function folderOf(owner: string) {
    const existing = folders.get(owner);
    if (existing) return existing;
    const id = `folder-${++serial}`;
    folders.set(owner, id);
    return id;
  }
  const drive: DriveFolder = {
    async findOrCreateFolder() {
      return folderOf(account);
    },
    async list(folderId) {
      return [...files]
        .filter(([, file]) => file.folderId === folderId)
        .map(([id, file]) => ({
          id,
          createdAt: file.createdAt,
          size: file.size,
          transactions: file.transactions,
        }));
    },
    async upload(folderId, _name, json, transactions) {
      if (![...folders.values()].includes(folderId))
        throw new DriveError('notFound', 'File not found');
      const id = `file-${++serial}`;
      const createdAt = clock();
      files.set(id, { account, folderId, json, createdAt, transactions, size: json.length });
      return { id, createdAt };
    },
    async download(id) {
      const file = files.get(id);
      if (!file) throw new DriveError('notFound', 'File not found');
      return file.json;
    },
    async remove(id) {
      deleted.push(id);
      files.delete(id);
    },
  };
  return {
    drive,
    files,
    folders,
    deleted,
    useAccount: (next: string) => {
      account = next;
    },
    /** Puts a backup in the app folder of the account, as another phone does. */
    addBackup(
      owner: string,
      file: Omit<DriveFile, 'account' | 'folderId' | 'size'> & { size?: number },
    ) {
      const id = `file-${++serial}`;
      files.set(id, { size: file.json.length, ...file, account: owner, folderId: folderOf(owner) });
      return id;
    },
  };
}

function accountOf(email: string): GoogleAccount {
  return { email, photoUrl: google.hasPhoto ? `https://photos.example/${email}` : null };
}

/**
 * The Google account and the Drive of a Jest test file. Replace `@/lib/google-sign-in` with
 * `googleSignInStandIn` and `@/lib/google-drive` with `googleDriveStandIn`, then call
 * `google.reset()` before each test.
 */
export const google = {
  /** The account that the account chooser returns next, or `null` when the user cancels. */
  chooser: 'you@example.com' as string | null,
  /** Makes the account chooser fail with this error. */
  signInError: null as Error | null,
  hasPhoto: true,
  /** The account that is signed in now. */
  signedIn: null as string | null,
  drive: fakeDrive(),
  /** Makes each upload to Drive fail with `error`, until the returned function runs. */
  failUploads(error: Error) {
    const { drive } = google.drive;
    const upload = drive.upload;
    drive.upload = async () => {
      throw error;
    };
    return () => {
      drive.upload = upload;
    };
  },
  reset() {
    google.chooser = 'you@example.com';
    google.signInError = null;
    google.hasPhoto = true;
    google.signedIn = null;
    google.drive = fakeDrive();
  },
};

export const googleSignInStandIn: typeof GoogleSignIn = {
  async signIn() {
    if (google.signInError) throw google.signInError;
    if (google.chooser === null) return null;
    google.signedIn = google.chooser;
    google.drive.useAccount(google.chooser);
    return accountOf(google.chooser);
  },
  async signOut() {
    google.signedIn = null;
  },
  // The Drive stand-in needs no token.
  async accessToken() {
    return '';
  },
  async invalidateToken() {},
};

/** Each call goes to the Drive of `google`, so that `google.reset()` gives a new Drive. */
export const googleDriveStandIn: typeof GoogleDrive = {
  createGoogleDrive: () => ({
    findOrCreateFolder: () => google.drive.drive.findOrCreateFolder(),
    list: (folderId) => google.drive.drive.list(folderId),
    upload: (...args) => google.drive.drive.upload(...args),
    download: (fileId) => google.drive.drive.download(fileId),
    remove: (fileId) => google.drive.drive.remove(fileId),
  }),
};
