import { uiCall } from './serverApi';

export type SavedSearch = {
  id: string;
  uri: string;
  name: string;
  query: string;
  tags: string[];
  scope: string | null;
  kind: 'room' | 'container' | null;
};

export const listSavedSearches = () => uiCall<{ searches: SavedSearch[] }>('home_saved_searches', { action: 'list' });
