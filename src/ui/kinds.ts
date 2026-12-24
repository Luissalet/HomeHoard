import { tr } from '../i18n';
import { Ionicons } from '@expo/vector-icons';

// Iconos coherentes en todo el inventario.

const ROOM_LINE_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  bedroom: 'bed-outline', living: 'tv-outline', kitchen: 'restaurant-outline', bathroom: 'water-outline',
  office: 'desktop-outline', garage: 'car-outline', storage: 'cube-outline', hall: 'enter-outline',
  kids: 'happy-outline', dining: 'restaurant-outline',
};
const CONTAINER_LINE_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  wardrobe: 'file-tray-outline', dresser: 'albums-outline', drawer: 'file-tray-outline', shelf: 'library-outline',
  cabinet: 'grid-outline', box: 'cube-outline', fridge: 'snow-outline', nightstand: 'bed-outline',
  desk: 'desktop-outline', chest: 'briefcase-outline', closet: 'file-tray-outline',
};
export const roomLineIcon = (kind?: string | null): keyof typeof Ionicons.glyphMap => (kind && ROOM_LINE_ICONS[kind]) || 'grid-outline';
export const containerLineIcon = (kind?: string | null): keyof typeof Ionicons.glyphMap => (kind && CONTAINER_LINE_ICONS[kind]) || 'file-tray-outline';

export const ROOM_KINDS: { key: string; label: string }[] = [
  { key: 'bedroom', label: tr('Dormitorio', 'Bedroom') },
  { key: 'living', label: tr('Salón', 'Living room') },
  { key: 'kitchen', label: tr('Cocina', 'Kitchen') },
  { key: 'bathroom', label: tr('Baño', 'Bathroom') },
  { key: 'office', label: tr('Oficina', 'Study') },
  { key: 'garage', label: tr('Garaje', 'Garage') },
  { key: 'storage', label: tr('Trastero', 'Storage room') },
  { key: 'dining', label: tr('Comedor', 'Dining room') },
];

export const CONTAINER_KINDS: { key: string; label: string }[] = [
  { key: 'wardrobe', label: tr('Armario', 'Wardrobe') },
  { key: 'dresser', label: tr('Cómoda', 'Chest of drawers') },
  { key: 'drawer', label: tr('Cajón', 'Drawer') },
  { key: 'shelf', label: tr('Estantería', 'Shelves') },
  { key: 'cabinet', label: tr('Alacena', 'Cupboard') },
  { key: 'box', label: tr('Caja', 'Box') },
  { key: 'fridge', label: tr('Nevera', 'Fridge') },
  { key: 'nightstand', label: tr('Mesita', 'Bedside table') },
  { key: 'chest', label: tr('Baúl', 'Trunk') },
];

export const containerKindLabel = (kind?: string | null): string =>
  CONTAINER_KINDS.find((k) => k.key === kind)?.label ?? tr('Mueble', 'Furniture');
export const roomKindLabel = (kind?: string | null): string =>
  ROOM_KINDS.find((k) => k.key === kind)?.label ?? tr('Habitación', 'Room');

// Paleta para habitaciones nuevas.
export const ROOM_COLORS = ['#5C8171', '#9A8060', '#647D93', '#9B705F', '#776D8D', '#7C8B5E', '#9D8254', '#697F77'];
