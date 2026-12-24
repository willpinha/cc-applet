const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const Mainloop = imports.mainloop;
const ByteArray = imports.byteArray;

const REGISTRY_DIR = GLib.build_filenamev([GLib.get_home_dir(), ".claude", "sessions"]);
const RECORDS_DIR = GLib.build_filenamev([GLib.get_user_runtime_dir(), "cc-applet"]);
const SHOWN_KINDS = ["interactive", "background"];

function readText(path) {
    try {
        return ByteArray.toString(GLib.file_get_contents(path)[1]);
    } catch (e) {
        return null;
    }
}

function readProcess(pid) {
    const stat = readText(`/proc/${pid}/stat`);
    if (!stat) return null;
    // The process name comes first, in parentheses, and may contain spaces
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return { parent: Number(fields[1]), startTime: fields[19] };
}

function processAncestors(pid) {
    const ancestors = [];
    for (let info = readProcess(pid); info && info.parent > 1; info = readProcess(info.parent))
        ancestors.push(info.parent);
    return ancestors;
}

// Reads the JSON files of a folder again only when something changes in it.
class WatchedFolder {
    constructor(path, pattern, onChange) {
        this._path = path;
        this._pattern = pattern;
        this._onChange = onChange;
        this._pending = 0;
        this.files = new Map();

        this._monitor = Gio.File.new_for_path(path)
            .monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._monitorId = this._monitor.connect("changed", () => this._queue());
        this._read();
    }

    // Several events arrive for a single change
    _queue() {
        if (this._pending) return;
        this._pending = Mainloop.timeout_add(50, () => {
            this._pending = 0;
            this._read();
            this._onChange();
            return GLib.SOURCE_REMOVE;
        });
    }

    _names() {
        const names = [];
        try {
            const folder = Gio.File.new_for_path(this._path)
                .enumerate_children("standard::name", Gio.FileQueryInfoFlags.NONE, null);
            for (let info = folder.next_file(null); info; info = folder.next_file(null))
                names.push(info.get_name());
            folder.close(null);
        } catch (e) {
            // The folder does not exist before the first session
        }
        return names.filter(name => this._pattern.test(name));
    }

    _read() {
        const files = new Map();
        for (const name of this._names()) {
            try {
                files.set(name, JSON.parse(readText(`${this._path}/${name}`)));
            } catch (e) {
                // Caught in the middle of a write, so the previous content is still the best
                if (this.files.has(name)) files.set(name, this.files.get(name));
            }
        }
        this.files = files;
    }

    destroy() {
        if (this._pending) Mainloop.source_remove(this._pending);
        this._monitor.disconnect(this._monitorId);
        this._monitor.cancel();
    }
}

class SessionStore {
    constructor(onChange) {
        GLib.mkdir_with_parents(RECORDS_DIR, 0o700);
        this._registry = new WatchedFolder(REGISTRY_DIR, /^\d+\.json$/, onChange);
        this._records = new WatchedFolder(RECORDS_DIR, /^[\w-]+\.json$/, onChange);
    }

    // Sessions whose process is still running, as { id, registry, record }
    sessions() {
        const registered = [...this._registry.files.values()].filter(entry => {
            if (!entry || !entry.sessionId || !SHOWN_KINDS.includes(entry.kind)) return false;
            const running = readProcess(entry.pid);
            return running && (!entry.procStart || running.startTime === String(entry.procStart));
        });
        if (registered.length > 0) {
            return registered.map(registry => ({
                id: registry.sessionId,
                registry,
                record: this._records.files.get(`${registry.sessionId}.json`) || null,
            }));
        }

        // The registry is internal to Claude Code and may change, but the hooks are not
        return [...this._records.files]
            .filter(([, record]) => record && readProcess(record.pid))
            .map(([name, record]) => ({
                id: name.replace(/\.json$/, ""),
                registry: { pid: record.pid, cwd: record.cwd },
                record,
            }));
    }

    destroy() {
        this._registry.destroy();
        this._records.destroy();
    }
}
