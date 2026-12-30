/* X阅读器 · IndexedDB 存储层（无依赖） */

const DB_NAME = 'mojuan-reader';
const DB_VERSION = 1;
let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) {
      reject(new Error('当前浏览器不支持 IndexedDB'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('books')) {
        db.createObjectStore('books', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('progress')) {
        db.createObjectStore('progress', { keyPath: 'bookId' });
      }
      if (!db.objectStoreNames.contains('marks')) {
        const store = db.createObjectStore('marks', { keyPath: 'id' });
        store.createIndex('bookId', 'bookId', { unique: false });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error || new Error('打开本地书库失败'));
    request.onblocked = () => reject(new Error('本地书库被其它页面占用，请关闭旧页面后重试'));
  });
  return dbPromise;
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('本地书库写入失败'));
    tx.onabort = () => reject(tx.error || new Error('本地书库操作被中止'));
  });
}

export async function getAllBooks() {
  const db = await openDb();
  const tx = db.transaction('books', 'readonly');
  return requestToPromise(tx.objectStore('books').getAll());
}

export async function getBook(id) {
  const db = await openDb();
  const tx = db.transaction('books', 'readonly');
  return requestToPromise(tx.objectStore('books').get(id));
}

export async function putBook(book) {
  const db = await openDb();
  const tx = db.transaction('books', 'readwrite');
  tx.objectStore('books').put(book);
  await txDone(tx);
}

export async function renameBook(id, title) {
  const db = await openDb();
  const tx = db.transaction('books', 'readwrite');
  const store = tx.objectStore('books');
  const request = store.get(id);
  request.onsuccess = () => {
    const book = request.result;
    if (book) {
      book.title = title;
      book.updatedAt = Date.now();
      store.put(book);
    }
  };
  await txDone(tx);
}

export async function getAllMarks() {
  const db = await openDb();
  const tx = db.transaction('marks', 'readonly');
  return requestToPromise(tx.objectStore('marks').getAll());
}

export async function deleteBook(id, { keepMarks = false, bookTitle = '' } = {}) {
  const db = await openDb();
  const tx = db.transaction(['books', 'progress', 'marks'], 'readwrite');
  tx.objectStore('books').delete(id);
  tx.objectStore('progress').delete(id);
  const marks = tx.objectStore('marks');
  const cursorRequest = marks.index('bookId').openCursor(IDBKeyRange.only(id));
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (cursor) {
      if (keepMarks) cursor.update({ ...cursor.value, bookTitle: cursor.value.bookTitle || bookTitle });
      else cursor.delete();
      cursor.continue();
    }
  };
  await txDone(tx);
}

export async function getAllProgress() {
  const db = await openDb();
  const tx = db.transaction('progress', 'readonly');
  return requestToPromise(tx.objectStore('progress').getAll());
}

export async function putProgress(progress) {
  const db = await openDb();
  const tx = db.transaction('progress', 'readwrite');
  tx.objectStore('progress').put(progress);
  await txDone(tx);
}

export async function getMarks(bookId) {
  const db = await openDb();
  const tx = db.transaction('marks', 'readonly');
  return requestToPromise(tx.objectStore('marks').index('bookId').getAll(IDBKeyRange.only(bookId)));
}

export async function putMark(mark) {
  const db = await openDb();
  const tx = db.transaction('marks', 'readwrite');
  tx.objectStore('marks').put(mark);
  await txDone(tx);
}

export async function deleteMark(id) {
  const db = await openDb();
  const tx = db.transaction('marks', 'readwrite');
  tx.objectStore('marks').delete(id);
  await txDone(tx);
}

export async function getMeta(key) {
  const db = await openDb();
  const tx = db.transaction('meta', 'readonly');
  const row = await requestToPromise(tx.objectStore('meta').get(key));
  return row ? row.value : undefined;
}

export async function setMeta(key, value) {
  const db = await openDb();
  const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').put({ key, value });
  await txDone(tx);
}
