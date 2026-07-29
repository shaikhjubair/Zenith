import { useState, useEffect, useMemo } from 'react';
import { collection, doc, setDoc, deleteDoc, onSnapshot } from 'firebase/firestore';
import { db, auth } from './firebase';
import { onAuthStateChanged } from 'firebase/auth';

export type StoreName = string;

interface StoreActions<T extends { id?: string | number }> {
  add: (item: Omit<T, 'id'>) => Promise<void>;
  update: (id: string | number, updates: Partial<T>) => Promise<void>;
  remove: (id: string | number) => Promise<void>;
  refresh: () => Promise<void>;
}

const generateId = () => {
  return Date.now().toString() + Math.random().toString(36).substring(2, 9);
};

export function useStore<T extends { id?: string | number }>(storeName: StoreName): [T[], StoreActions<T>, boolean] {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);

  const storageKey = `zenith_${storeName}`;

  // 1. Listen for Firebase Authentication
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setUserId(user ? user.uid : null);
      if (!user) setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  // 2. Real-Time Cloud Sync & Auto-Migration from localStorage
  useEffect(() => {
    if (!userId) return;

    const colRef = collection(db, `users/${userId}/${storeName}`);
    const unsubscribe = onSnapshot(colRef, (snapshot) => {
      // Auto-migrate from LocalStorage if Cloud is completely empty
      const localData = localStorage.getItem(storageKey);
      if (snapshot.empty && localData && localData !== '[]') {
        try {
          const parsedLocal = JSON.parse(localData);
          parsedLocal.forEach(async (item: any) => {
            const docId = String(item.id || generateId());
            await setDoc(doc(db, `users/${userId}/${storeName}`, docId), item);
          });
        } catch (e) {
          console.error("Migration error:", e);
        }
      }

      // Update state and keep localStorage as offline fallback
      const fetchedItems = snapshot.docs.map(d => ({ id: d.id, ...d.data() })) as T[];
      setItems(fetchedItems);
      localStorage.setItem(storageKey, JSON.stringify(fetchedItems));
      setLoading(false);
    }, (error) => {
      console.error(`Firebase error on ${storeName}:`, error);
      // Graceful fallback: load from localStorage if Firestore fails
      try {
        const localData = localStorage.getItem(storageKey);
        if (localData) setItems(JSON.parse(localData));
      } catch (e) {
        console.error("LocalStorage fallback failed:", e);
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, [storeName, userId, storageKey]);

  // 3. Bridge: catch legacy db.ts localStorage patch events and push them to Firestore
  useEffect(() => {
    const handleCustomChange = async (e: Event) => {
      const customEvent = e as CustomEvent;
      if (customEvent.detail === storageKey && auth.currentUser) {
        const localData = localStorage.getItem(storageKey);
        if (localData) {
          try {
            const parsed = JSON.parse(localData);
            for (const item of parsed) {
              const docId = String(item.id);
              await setDoc(
                doc(db, `users/${auth.currentUser.uid}/${storeName}`, docId),
                item,
                { merge: true }
              );
            }
          } catch (err) {
            console.error("Sync back error", err);
          }
        }
      }
    };
    window.addEventListener('zenith-store-update', handleCustomChange);
    return () => window.removeEventListener('zenith-store-update', handleCustomChange);
  }, [storeName, storageKey]);

  // 4. Cloud-first CRUD actions
  const actions: StoreActions<T> = useMemo(() => ({
    add: async (item) => {
      if (!auth.currentUser) return;
      const docId = generateId();
      const newItem = { id: docId, ...item };
      await setDoc(doc(db, `users/${auth.currentUser.uid}/${storeName}`, docId), newItem);
    },

    update: async (id, updates) => {
      if (!auth.currentUser) return;
      await setDoc(
        doc(db, `users/${auth.currentUser.uid}/${storeName}`, String(id)),
        updates,
        { merge: true }
      );
    },

    remove: async (id) => {
      if (!auth.currentUser) return;
      await deleteDoc(doc(db, `users/${auth.currentUser.uid}/${storeName}`, String(id)));
    },

    refresh: async () => {
      // Handled automatically by Firebase onSnapshot — no-op
    },
  }), [storeName]);

  return [items, actions, loading];
}
