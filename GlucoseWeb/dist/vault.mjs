const encoder = new TextEncoder();
const maxSize = 16 * 1024 * 1024;
const encode = bytes => {
    const src = new Uint8Array(bytes);
    let text = "";
    for (let index = 0; index < src.length; index += 8192) text += String.fromCharCode(...src.subarray(index,index+8192));
    return btoa(text);
};
const decode = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
const context = envelope => encoder.encode("GlucoseJournal:v1:" + envelope.id.toUpperCase());

export async function keyFor(envelope, passphrase) {
    if (!envelope || envelope.format !== 1 ||
        !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(envelope.id) ||
        typeof envelope.salt !== "string" || envelope.salt.length !== 24 ||
        typeof envelope.sealed !== "string" || envelope.sealed.length > maxSize * 1.34 ||
        encoder.encode(passphrase).length > 1024) throw Error("Invalid profile or backup format.");
    const salt = decode(envelope.salt);
    if (salt.length !== 16) throw Error("Invalid backup salt.");
    const initial = await crypto.subtle.importKey("raw", encoder.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations:600_000,hash:"SHA-256"},
        initial, {name:"AES-GCM",length:256}, false, ["encrypt","decrypt"]);
}
export async function seal(envelope, key, journal) {
    const bytes = encoder.encode(JSON.stringify(journal));
    if (bytes.length > maxSize - 28) throw Error("Journal is full. Export your records before adding more.");
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:context(envelope)},key,bytes);
    const sealed = new Uint8Array(encrypted.byteLength + 12);
    sealed.set(iv);
    sealed.set(new Uint8Array(encrypted),12);
    return {...envelope,sealed:encode(sealed)};
}
export async function unlock(envelope, passphrase) {
    const key = await keyFor(envelope,passphrase);
    return {key,journal:await decryptJournal(envelope,key)};
}

export async function decryptJournal(envelope,key) {
    let journal;
    try {
        const bytes = decode(envelope.sealed);
        const data = await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(0,12),additionalData:context(envelope)},key,bytes.slice(12));
        journal = JSON.parse(new TextDecoder().decode(data));
    } catch { throw Error("The passphrase or encrypted backup could not be verified."); }
    if (journal.schema !== 1 || !Array.isArray(journal.entries)) throw Error("This backup requires a compatible app version.");
    return journal;
}
export async function createVault(passphrase,journal) {
    if (passphrase.length < 14) throw Error("Use a unique passphrase with at least 14 characters.");
    const envelope = {format:1,id:crypto.randomUUID().toUpperCase(),salt:encode(crypto.getRandomValues(new Uint8Array(16))),sealed:""};
    const key = await keyFor(envelope,passphrase);
    return {envelope:await seal(envelope,key,journal),key,journal};
}

let database;
function db() {
    database ??= new Promise((resolve,reject) => {
        const open = indexedDB.open("glucose-journal",1);
        open.onupgradeneeded = () => open.result.createObjectStore("profiles",{keyPath:"id"});
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => { database = null; reject(open.error); };
    });
    return database;
}
export async function readProfiles(id) {
    const conn = await db();
    return new Promise((resolve,reject) => {
        const store = conn.transaction("profiles").objectStore("profiles");
        const request = id ? store.get(id) : store.getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}
export async function writeProfile(envelope, revision, remove = false, cloudLink) {
    const conn = await db();
    return new Promise((resolve,reject) => {
        const id = envelope.id.toUpperCase();
        const tx = conn.transaction("profiles","readwrite");
        const store = tx.objectStore("profiles");
        const request = store.get(id);
        let error;
        request.onsuccess = () => {
            if (request.result?.revision !== revision) {
                error = Error(revision === undefined ? "This profile already exists here." : "This profile changed elsewhere. Lock and reopen it.");
                tx.abort();
                return;
            }
            if (remove) store.delete(id);
            else store.put({...request.result,id,envelope,revision:(revision ?? 0)+1,cloudLink:cloudLink ?? request.result?.cloudLink});
        };
        tx.oncomplete = () => resolve((revision ?? 0)+1);
        tx.onabort = () => reject(error || tx.error || Error("Could not save the profile."));
    });
}

export async function setRememberedProfile(id, key) {
    const conn = await db();
    return new Promise((resolve,reject) => {
        const tx = conn.transaction("profiles","readwrite");
        const store = tx.objectStore("profiles");
        const request = store.get(id);
        let grant;
        request.onsuccess = () => {
            const profile = request.result;
            if (!profile) { tx.abort(); return; }
            delete profile.remembered;
            if (key) {
                grant = crypto.randomUUID();
                profile.remembered = {grant,key};
            }
            try { store.put(profile); }
            catch { tx.abort(); }
        };
        tx.oncomplete = () => resolve(grant);
        tx.onabort = () => reject(tx.error || Error("This browser could not update the saved sign-in."));
    });
}

export async function openRememberedProfile(id) {
    const row = await readProfiles(id);
    if (!row?.remembered) throw Error("This profile needs its passphrase.");
    const {key,grant} = row.remembered;
    const journal = await decryptJournal(row.envelope,key);
    const current = await readProfiles(id);
    if (current?.remembered?.grant !== grant || current.revision !== row.revision)
        throw Error("This profile changed in another tab. Try opening it again.");
    return {key,grant,journal,envelope:row.envelope,revision:row.revision};
}
