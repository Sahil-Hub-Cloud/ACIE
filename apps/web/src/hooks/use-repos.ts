import { create } from 'zustand';
import { ApiClient } from '../lib/api';

interface ReposState {
  repos: any[];
  activeRepo: any | null;
  graph: { nodes: any[]; edges: any[]; services: any[]; source?: string; note?: string } | null;
  loading: boolean;
  error: string | null;
  indexingNote: string | null;
  fetchRepos: () => Promise<void>;
  fetchRepo: (id: number) => Promise<void>;
  fetchGraph: (id: number) => Promise<void>;
  addRepo: (data: any) => Promise<void>;
  removeRepo: (id: number) => Promise<void>;
  indexRepo: (id: number) => Promise<void>;
  updateRepoGate: (
    id: number,
    data: {
      plan_tier?: 'free' | 'hobby' | 'team' | 'pro' | 'enterprise';
      gate_enabled?: boolean;
      gate_threshold?: number;
      gate_path_rules?: Array<{ pattern: string; threshold: number }>;
    }
  ) => Promise<void>;
  clearIndexingNote: () => void;
}

export const useRepos = create<ReposState>((set, get) => ({
  repos: [],
  activeRepo: null,
  graph: null,
  loading: false,
  error: null,
  indexingNote: null,

  fetchRepos: async () => {
    set({ loading: true, error: null, indexingNote: null });
    try {
      const repos = await ApiClient.getRepos();
      set({ repos, loading: false });
    } catch (err) {
      set({ error: (err as Error).message, loading: false });
    }
  },

  fetchRepo: async (id: number) => {
    set({ loading: true, error: null });
    try {
      const activeRepo = await ApiClient.getRepo(id);
      set({ activeRepo, loading: false });
    } catch (err) {
      set({ error: (err as Error).message, loading: false });
    }
  },

  fetchGraph: async (id: number) => {
    set({ loading: true, error: null });
    try {
      const graph = await ApiClient.getRepoGraph(id);
      set({ graph, loading: false });
    } catch (err) {
      set({ error: (err as Error).message, loading: false });
    }
  },

  addRepo: async (data: any) => {
    set({ loading: true, error: null });
    try {
      await ApiClient.addRepo(data);
      await get().fetchRepos();
    } catch (err) {
      set({ error: (err as Error).message, loading: false });
    }
  },

  removeRepo: async (id: number) => {
    set({ loading: true, error: null });
    try {
      await ApiClient.removeRepo(id);
      await get().fetchRepos();
      if (get().activeRepo?.id === id) {
        set({ activeRepo: null, graph: null });
      }
    } catch (err) {
      set({ error: (err as Error).message, loading: false });
    }
  },

  indexRepo: async (id: number) => {
    set({ error: null, indexingNote: null });
    try {
      await ApiClient.indexRepo(id);
    } catch (err: any) {
      const message = err?.message || '';
      // 501 means server-side indexing isn't available yet (it runs in the
      // CLI). That's expected, not a grid-breaking error — surface it as a
      // repo-scoped hint instead of hiding the entire repo list.
      if (/501/.test(message) || message.includes('not available yet')) {
        set({ indexingNote: 'Server-side indexing is not available yet. Run `acie index` locally.' });
        return;
      }
      set({ error: message || 'Indexing failed' });
    }
  },

  updateRepoGate: async (id, data) => {
    set({ error: null });
    const updated = await ApiClient.updateRepoGate(id, data);
    set((state) => ({
      activeRepo: state.activeRepo?.id === id ? updated : state.activeRepo,
      repos: state.repos.map((r) => (r.id === id ? updated : r)),
    }));
  },

  clearIndexingNote: () => set({ indexingNote: null }),
}));
