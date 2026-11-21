// In-memory / temporary store for captured screenshots so they can be viewed via /api/screenshot/[id]

interface StoredScreenshot {
  dataUri: string; // "data:image/jpeg;base64,..."
  contentType: string;
  buffer: Buffer;
  createdAt: number;
}

const globalStore = global as unknown as {
  __screenshotStore?: Map<string, StoredScreenshot>;
};

if (!globalStore.__screenshotStore) {
  globalStore.__screenshotStore = new Map();
}

export const screenshotStore = globalStore.__screenshotStore;

export function saveScreenshot(id: string, dataUri: string): string {
  try {
    const matches = dataUri.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
    if (matches && matches.length === 3) {
      const contentType = matches[1];
      const buffer = Buffer.from(matches[2], 'base64');
      screenshotStore.set(id, {
        dataUri,
        contentType,
        buffer,
        createdAt: Date.now(),
      });
      return `/api/screenshot/${id}`;
    }
  } catch (err) {
    console.error('Error saving screenshot to store:', err);
  }
  return dataUri;
}

export function getScreenshot(id: string): StoredScreenshot | undefined {
  return screenshotStore.get(id);
}
