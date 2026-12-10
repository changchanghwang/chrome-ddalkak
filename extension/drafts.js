export const draftDatabase = new Promise((resolve, reject) => {
  const request = indexedDB.open('ddalkak-drafts', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('captures');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
