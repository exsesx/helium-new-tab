import { PREFERENCES_KEY } from "./model.js";

// Permissions differ per device, so each device keeps its own service-icon choice.
const DEVICE_KEYS = ["showServiceIcons"];
// Stay well below chrome.storage.sync's write quota while someone types a font name.
const WRITE_DELAY = 1000;
// Names this device in its changes. Local storage is per device, so it is never synced.
const DEVICE_ID_KEY = `${PREFERENCES_KEY}-device`;

function syncArea() {
  return typeof chrome !== "undefined" ? chrome.storage?.sync : undefined;
}

function shared(value) {
  const result = { ...value };

  for (const key of DEVICE_KEYS) {
    delete result[key];
  }

  return result;
}

// Combine synced preferences with this device's own keys. Returns undefined for no data.
export function mergeSynced(value, local) {
  if (!value || typeof value !== "object") {
    return undefined;
  }

  const result = { ...value };

  for (const key of DEVICE_KEYS) {
    result[key] = local[key];
  }

  // shortcut: versions before 1.6.0 drop the background keys they do not know, so a copy
  // without them keeps this device's background. Remove once no device runs 1.5.0 or older.
  if (!("backdrop" in value)) {
    result.backdrop = local.backdrop;
    result.pageColor = local.pageColor;
  }

  return result;
}

// Preferences by default; pinned sites pass their own key.
export async function readSynced(key = PREFERENCES_KEY) {
  const area = syncArea();

  if (!area) {
    return undefined;
  }

  try {
    return (await area.get(key))[key];
  } catch {
    return undefined;
  }
}

// Reads a synced item that can arrive late, such as at startup. `changes` counts this tab's
// changes to the item: its own edits and those it takes from other tabs and other devices. When
// that count moves while the read is pending, the snapshot is older than what the tab shows, so
// it is stale.
export async function readSyncedSnapshot(changes, key = PREFERENCES_KEY) {
  const before = changes();
  const value = await readSynced(key);

  return { value, stale: changes() !== before };
}

// Debounces writes of the current value; flush() sends a pending write at once so closing the
// tab cannot drop it. onWrite learns whether each write reached sync.
export function createSyncWriter(getValue, key = PREFERENCES_KEY, onWrite = () => {}) {
  let timer;
  let changed = false;

  function flush() {
    const area = syncArea();

    clearTimeout(timer);

    if (!changed) {
      return;
    }

    changed = false;

    if (!area) {
      return;
    }

    // A rejected write, such as one over the item quota, leaves the change in local storage only;
    // sync retries on the next save.
    area.set({ [key]: shared(getValue()) }).then(
      () => onWrite(true),
      () => onWrite(false),
    );
  }

  function write() {
    changed = true;

    clearTimeout(timer);
    timer = setTimeout(flush, WRITE_DELAY);
  }

  return { write, flush };
}

export function deviceId() {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);

    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(DEVICE_ID_KEY, id);
    }

    return id;
  } catch {
    // Without storage, each tab orders only its own changes.
    return crypto.randomUUID();
  }
}

// Keeps this device's changes in order. Each change gets a later stamp than the last, and a
// copy of an earlier one that arrives late, such as the sync event of a previous write or
// another tab passing it on, is not current. Copies from other devices, or from versions
// without stamps, always are.
export function createChangeOrder(device, initial) {
  let latest = initial?.changedBy === device ? initial.changedAt : 0;

  return {
    stamp(value) {
      latest = Math.max(Date.now(), latest + 1);
      value.changedAt = latest;
      value.changedBy = device;
    },

    isCurrent(value) {
      if (value?.changedBy !== device || !Number.isFinite(value.changedAt)) {
        return true;
      }

      if (value.changedAt < latest) {
        return false;
      }

      latest = value.changedAt;

      return true;
    },
  };
}

export function onSyncedChange(listener, key = PREFERENCES_KEY) {
  const storage = typeof chrome !== "undefined" ? chrome.storage : undefined;

  storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName === "sync" && Object.hasOwn(changes, key)) {
      listener(changes[key].newValue);
    }
  });
}
