import { Ionicons } from '../ui/Icon';
import React, { useMemo, useRef, useState } from 'react';
import { dropOn, thing } from '../features/houseGestures';
import { things, tr } from '../i18n';
import { LayoutChangeEvent, PanResponder, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Line, Rect, Text as SvgText } from 'react-native-svg';
import type { Container as DbContainer, FloorPlan, ID, Rect as DbRect, Room } from '../db/types';
import { colors, fonts, radius, space, type } from '../theme';
import { IconButton, merge } from '../ui/components';

const ZOOM_STEPS = [1, 1.5, 2, 3];
const ROOM_SNAP = 10; // cm
const CONT_SNAP = 5; // cm
const ROOM_MIN = 80; // cm
const CONT_MIN = 20; // cm

const snap = (v: number, step: number) => Math.round(v / step) * step;

type Sel = { kind: 'room' | 'container'; id: ID } | null;

interface Ghost {
  kind: 'room' | 'container';
  id: ID;
  rect: DbRect;
}

interface DragState {
  mode: 'move' | 'resize';
  kind: 'room' | 'container';
  id: ID;
  orig: DbRect;
  roomOfContainer?: Room;
}

/** Las habitaciones sin medidas (creadas sin dibujarlas) se colocan en fila debajo de las demás, para que el plano no salga vacío. */
export function arranged(rooms: Room[]): Room[] {
  const has = (r: Room) => [r.x_cm, r.y_cm, r.width_cm, r.height_cm].every((n) => Number.isFinite(n)) && r.width_cm > 0 && r.height_cm > 0;
  const drawn = rooms.filter(has);
  const top = drawn.reduce((y, r) => Math.max(y, r.y_cm + r.height_cm), 0) + (drawn.length ? 40 : 0);
  let i = 0;
  return rooms.map((r) => (has(r) ? r : { ...r, x_cm: (i % 3) * 320, y_cm: top + Math.floor(i++ / 3) * 270, width_cm: 300, height_cm: 250 }));
}

export function FloorPlanView({
  still = false,
  flow = false,
  zoom,
  plan,
  roomCounts,
  onSelectRoom,
  onSelectContainer,
  editable = false,
  onRoomGeometry,
  onContainerGeometry,
}: {
  /** Sin botones de zoom: para enseñarlo dentro de otra pantalla. */
  still?: boolean;
  /** Dentro de una página que se desplaza: ocupa el ancho y toma el alto que le toque. */
  flow?: boolean;
  /** El aumento, cuando los botones (PlanZoom) los pone la página. */
  zoom?: number;
  plan: FloorPlan;
  roomCounts?: Record<ID, number>;
  onSelectRoom: (roomId: ID) => void;
  onSelectContainer: (containerId: ID) => void;
  /** Modo edición: arrastra para mover, tira de la esquina para redimensionar. */
  editable?: boolean;
  onRoomGeometry?: (roomId: ID, rect: DbRect) => void | Promise<void>;
  onContainerGeometry?: (containerId: ID, rect: DbRect) => void | Promise<void>;
}) {
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [ownZoom, setZoomIdx] = useState(0);
  const zoomIdx = zoom ?? ownZoom;
  const [selected, setSelected] = useState<Sel>(null);
  const [ghost, setGhost] = useState<Ghost | null>(null);

  const { floor, rootContainers } = plan;
  const rooms = useMemo(() => arranged(plan.rooms), [plan.rooms]);

  // Límites reales del contenido (por si hay habitaciones fuera de las medidas iniciales del floor).
  const contentW = useMemo(
    () => Math.max(editable ? floor.width_cm || 0 : 0, ...rooms.map((r) => r.x_cm + r.width_cm), 1),
    [floor.width_cm, rooms, editable]
  );
  const contentH = useMemo(
    () => Math.max(editable ? floor.height_cm || 0 : 0, ...rooms.map((r) => r.y_cm + r.height_cm), 1),
    [floor.height_cm, rooms, editable]
  );

  const fitScale = !box.w || (!flow && !box.h) ? 0 : Math.min((box.w - 24) / contentW, ((flow ? 520 : box.h) - 24) / contentH);
  // El nivel inicial siempre muestra el plano completo, también en pantallas anchas.
  const scale = editable ? fitScale : fitScale * ZOOM_STEPS[zoomIdx];
  const svgW = contentW * scale;
  const svgH = contentH * scale;

  const onLayout = (e: LayoutChangeEvent) =>
    setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height });

  // ── Drag & resize (solo en modo edición) ─────────────────────
  const drag = useRef<DragState | null>(null);
  const ghostRef = useRef<Ghost | null>(null);
  const setGhostBoth = (g: Ghost | null) => {
    ghostRef.current = g;
    setGhost(g);
  };

  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const roomsRef = useRef(rooms);
  roomsRef.current = rooms;
  const contsRef = useRef(rootContainers);
  contsRef.current = rootContainers;
  const selRef = useRef(selected);
  selRef.current = selected;
  const dimsRef = useRef({ contentW, contentH });
  dimsRef.current = { contentW, contentH };

  const findRoom = (id: ID) => roomsRef.current.find((r) => r.id === id);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (evt) => {
          const s = scaleRef.current;
          if (!s) return;
          const cx = evt.nativeEvent.locationX / s;
          const cy = evt.nativeEvent.locationY / s;
          const sel = selRef.current;

          // 1) ¿Está tirando del tirador de redimensionado del elemento seleccionado?
          if (sel) {
            const rect = currentRectOf(sel);
            if (rect) {
              const hx = rect.x_cm + rect.width_cm;
              const hy = rect.y_cm + rect.height_cm;
              const rPx = 18 / s; // radio de agarre en cm
              if (Math.hypot(cx - hx, cy - hy) <= rPx) {
                drag.current = {
                  mode: 'resize',
                  kind: sel.kind,
                  id: sel.id,
                  orig: rect,
                  roomOfContainer: sel.kind === 'container' ? roomOfCont(sel.id) : undefined,
                };
                return;
              }
            }
          }

          // 2) ¿Ha tocado un mueble? (por encima de las habitaciones)
          for (const c of [...contsRef.current].reverse()) {
            const room = findRoom(c.room_id);
            if (!room || c.x_cm == null || c.y_cm == null || c.width_cm == null || c.height_cm == null) continue;
            const ax = room.x_cm + c.x_cm;
            const ay = room.y_cm + c.y_cm;
            if (cx >= ax && cx <= ax + c.width_cm && cy >= ay && cy <= ay + c.height_cm) {
              setSelected({ kind: 'container', id: c.id });
              drag.current = {
                mode: 'move',
                kind: 'container',
                id: c.id,
                orig: { x_cm: c.x_cm, y_cm: c.y_cm, width_cm: c.width_cm, height_cm: c.height_cm },
                roomOfContainer: room,
              };
              return;
            }
          }

          // 3) ¿Una habitación?
          for (const r of [...roomsRef.current].reverse()) {
            if (cx >= r.x_cm && cx <= r.x_cm + r.width_cm && cy >= r.y_cm && cy <= r.y_cm + r.height_cm) {
              setSelected({ kind: 'room', id: r.id });
              drag.current = {
                mode: 'move',
                kind: 'room',
                id: r.id,
                orig: { x_cm: r.x_cm, y_cm: r.y_cm, width_cm: r.width_cm, height_cm: r.height_cm },
              };
              return;
            }
          }

          // 4) Vacío: deselecciona.
          setSelected(null);
          drag.current = null;
        },
        onPanResponderMove: (_evt, g) => {
          const d = drag.current;
          const s = scaleRef.current;
          if (!d || !s) return;
          const dxCm = g.dx / s;
          const dyCm = g.dy / s;
          const { contentW: cw, contentH: ch } = dimsRef.current;
          const step = d.kind === 'room' ? ROOM_SNAP : CONT_SNAP;
          const min = d.kind === 'room' ? ROOM_MIN : CONT_MIN;

          if (d.mode === 'move') {
            let nx = snap(d.orig.x_cm + dxCm, step);
            let ny = snap(d.orig.y_cm + dyCm, step);
            if (d.kind === 'room') {
              nx = Math.min(Math.max(0, nx), cw - d.orig.width_cm);
              ny = Math.min(Math.max(0, ny), ch - d.orig.height_cm);
            } else if (d.roomOfContainer) {
              const room = d.roomOfContainer;
              nx = Math.min(Math.max(0, nx), Math.max(0, room.width_cm - d.orig.width_cm));
              ny = Math.min(Math.max(0, ny), Math.max(0, room.height_cm - d.orig.height_cm));
            }
            setGhostBoth({ kind: d.kind, id: d.id, rect: { ...d.orig, x_cm: nx, y_cm: ny } });
          } else {
            let nw = snap(d.orig.width_cm + dxCm, step);
            let nh = snap(d.orig.height_cm + dyCm, step);
            nw = Math.max(min, nw);
            nh = Math.max(min, nh);
            if (d.kind === 'room') {
              nw = Math.min(nw, cw - d.orig.x_cm);
              nh = Math.min(nh, ch - d.orig.y_cm);
            } else if (d.roomOfContainer) {
              nw = Math.min(nw, d.roomOfContainer.width_cm - d.orig.x_cm);
              nh = Math.min(nh, d.roomOfContainer.height_cm - d.orig.y_cm);
            }
            setGhostBoth({ kind: d.kind, id: d.id, rect: { ...d.orig, width_cm: nw, height_cm: nh } });
          }
        },
        onPanResponderRelease: () => {
          const d = drag.current;
          const g = ghostRef.current;
          drag.current = null;
          if (d && g && g.id === d.id) {
            if (d.kind === 'room') onRoomGeometry?.(d.id, g.rect);
            else onContainerGeometry?.(d.id, g.rect);
          }
          setGhostBoth(null);
        },
        onPanResponderTerminate: () => {
          drag.current = null;
          setGhostBoth(null);
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onRoomGeometry, onContainerGeometry]
  );

  function roomOfCont(cid: ID): Room | undefined {
    const c = contsRef.current.find((x) => x.id === cid);
    return c ? findRoom(c.room_id) : undefined;
  }

  /** Rect vigente de la selección (con ghost si se está arrastrando). */
  function currentRectOf(sel: NonNullable<Sel>): DbRect | null {
    const g = ghostRef.current;
    if (g && g.id === sel.id) {
      if (sel.kind === 'container') {
        const room = roomOfCont(sel.id);
        if (!room) return null;
        return { ...g.rect, x_cm: room.x_cm + g.rect.x_cm, y_cm: room.y_cm + g.rect.y_cm };
      }
      return g.rect;
    }
    if (sel.kind === 'room') {
      const r = findRoom(sel.id);
      return r ? { x_cm: r.x_cm, y_cm: r.y_cm, width_cm: r.width_cm, height_cm: r.height_cm } : null;
    }
    const c = contsRef.current.find((x) => x.id === sel.id);
    const room = c ? findRoom(c.room_id) : undefined;
    if (!c || !room || c.x_cm == null || c.y_cm == null || c.width_cm == null || c.height_cm == null) return null;
    return { x_cm: room.x_cm + c.x_cm, y_cm: room.y_cm + c.y_cm, width_cm: c.width_cm, height_cm: c.height_cm };
  }

  // Rects efectivos (aplicando ghost mientras se arrastra).
  const roomRect = (r: Room): DbRect =>
    ghost && ghost.kind === 'room' && ghost.id === r.id
      ? ghost.rect
      : { x_cm: r.x_cm, y_cm: r.y_cm, width_cm: r.width_cm, height_cm: r.height_cm };

  const contRect = (c: DbContainer): DbRect | null => {
    if (c.x_cm == null || c.y_cm == null || c.width_cm == null || c.height_cm == null) return null;
    return ghost && ghost.kind === 'container' && ghost.id === c.id
      ? ghost.rect
      : { x_cm: c.x_cm, y_cm: c.y_cm, width_cm: c.width_cm, height_cm: c.height_cm };
  };

  // Líneas de rejilla cada 100 cm.
  const gridLines: React.ReactElement[] = [];
  if (editable && scale > 0) {
    for (let x = 0; x <= contentW; x += 100) {
      gridLines.push(<Line key={`vx${x}`} x1={x} y1={0} x2={x} y2={contentH} stroke={colors.border} strokeWidth={1 / scale} />);
    }
    for (let y = 0; y <= contentH; y += 100) {
      gridLines.push(<Line key={`hy${y}`} x1={0} y1={y} x2={contentW} y2={y} stroke={colors.border} strokeWidth={1 / scale} />);
    }
  }

  const selectedRect = selected && editable ? currentRectOf(selected) : null;

  // Para mirar: cada habitación y cada mueble es una pieza que se pulsa, se elige con el teclado y recibe lo que se arrastra.
  const names: React.ReactElement[] = [];
  const house = editable || !scale ? null : (
    <>
      {rooms.map((room) => {
        const w = room.width_cm * scale, h = room.height_cm * scale;
        const n = roomCounts?.[room.id];
        // El nombre va abajo; si hay un mueble, arriba; y si también, en medio. Siempre por encima de los muebles.
        const boxes = rootContainers.filter((c) => c.room_id === room.id && c.y_cm != null && c.height_cm);
        const small = w < 90, counted = !!n && h > 70;
        const text = (counted ? 48 : 26) / scale;
        const free = (from: number) => !boxes.some((c) => c.y_cm! < from + text && c.y_cm! + c.height_cm! > from && (c.x_cm ?? 0) < 150 / scale);
        const at = free(room.height_cm - text) ? { bottom: 6 } : free(0) ? { top: 6 } : { top: h / 2 - (counted ? 20 : 10) };
        names.push(
          <View key={`n${room.id}`} pointerEvents="none" style={[styles.roomNames, { left: room.x_cm * scale, top: room.y_cm * scale, width: w, height: h }]}>
            <View style={[styles.roomText, small && { left: 4, right: 0 }, at]}>
              <Text style={[styles.roomName, small && { fontSize: type.f1 }]} numberOfLines={small && h > 60 && !counted ? 2 : 1}>{room.name}</Text>
              {counted ? <Text style={styles.roomCount}>{small ? n : things(n!)}</Text> : null}
            </View>
          </View>
        );
        return (
          <Pressable key={room.id} accessibilityRole="button" accessibilityLabel={n ? `${room.name}, ${things(n)}` : room.name} onPress={() => onSelectRoom(room.id)} {...merge(thing('room', room.id, room.name, { dataSet: dropOn('room', room.id) }), 'lookRoom')}
            style={[styles.room, { left: room.x_cm * scale, top: room.y_cm * scale, width: w, height: h }]}>
            {room.color ? <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: room.color, opacity: 0.13 }]} {...({ dataSet: { look: 'data' } } as object)} /> : null}
          </Pressable>
        );
      })}
      {rootContainers.map((c) => {
        const room = rooms.find((x) => x.id === c.room_id);
        if (!room || c.x_cm == null || c.y_cm == null || !c.width_cm || !c.height_cm) return null;
        const w = c.width_cm * scale, h = c.height_cm * scale;
        const at = { left: (room.x_cm + c.x_cm) * scale, top: (room.y_cm + c.y_cm) * scale, width: w, height: h };
        if (flow && (w < 32 || h < 28)) return <View key={c.id} pointerEvents="none" style={[styles.box, at]} />; // no cabe un dedo: se entra por la habitación
        return (
          <Pressable key={c.id} accessibilityRole="button" accessibilityLabel={c.name} onPress={() => onSelectContainer(c.id)} {...merge(thing('container', c.id, c.name, { dataSet: dropOn('container', c.id) }), 'lookRoom')} {...({ title: c.name } as object)}
            style={[styles.box, at]}>
            {w >= 6 * Math.min(10, c.name.length) && h >= 20 ? <Text style={styles.boxName} numberOfLines={h >= 34 ? 2 : 1}>{c.name}</Text> : null}
          </Pressable>
        );
      })}
      {names}
    </>
  );

  const svg =
    editable && scale > 0 ? (
      <Svg width={svgW} height={svgH} viewBox={`0 0 ${contentW} ${contentH}`} pointerEvents="none">
        {/* Fondo del lienzo */}
        <Rect x={0} y={0} width={contentW} height={contentH} fill={colors.surface} />
        {gridLines}

        {/* Habitaciones */}
        {rooms.map((room) => {
          const rect = roomRect(room);
          const labelSize = Math.min(18 / scale, rect.width_cm * 0.1, rect.height_cm * 0.15);
          const isSel = editable && selected?.kind === 'room' && selected.id === room.id;
          return (
            <G key={room.id}>
              <Rect
                x={rect.x_cm}
                y={rect.y_cm}
                width={rect.width_cm}
                height={rect.height_cm}
                rx={6}
                fill={room.color ?? colors.surface2}
                fillOpacity={isSel ? 0.34 : 0.2}
                stroke={isSel ? colors.accent2 : room.color ?? colors.textDim}
                strokeWidth={(isSel ? 3 : 2) / scale}
              />
              <SvgText
                x={rect.x_cm + rect.width_cm / 2}
                y={rect.y_cm + rect.height_cm * 0.54}
                fill={colors.text}
                fontSize={labelSize}
                fontWeight="700"
                fontFamily={fonts.sans ?? 'sans-serif'}
                textAnchor="middle"
              >
                {room.name}
              </SvgText>
            </G>
          );
        })}

        {/* Muebles raíz (coords relativas a su habitación) */}
        {rootContainers.map((c) => {
          const room = rooms.find((r) => r.id === c.room_id);
          const rel = contRect(c);
          if (!room || !rel) return null;
          const rBase = roomRect(room);
          const ax = rBase.x_cm + rel.x_cm;
          const ay = rBase.y_cm + rel.y_cm;
          const isSel = editable && selected?.kind === 'container' && selected.id === c.id;
          return (
            <G key={c.id}>
              <Rect
                x={ax}
                y={ay}
                width={rel.width_cm}
                height={rel.height_cm}
                rx={3}
                fill={colors.key}
                stroke={isSel ? colors.accent2 : colors.textDim}
                strokeWidth={(isSel ? 2.5 : 1.5) / scale}
              />
              <SvgText
                x={ax + rel.width_cm / 2}
                y={ay + rel.height_cm / 2 + 6}
                fill={colors.text}
                fontSize={Math.min(11 / scale, rel.height_cm * 0.32, rel.width_cm * 0.17)}
                fontFamily={fonts.sans ?? 'sans-serif'}
                textAnchor="middle"
              >
                {c.name}
              </SvgText>
            </G>
          );
        })}

        {/* Tirador de redimensionado de la selección */}
        {selectedRect ? (
          <>
            <Rect
              x={selectedRect.x_cm}
              y={selectedRect.y_cm}
              width={selectedRect.width_cm}
              height={selectedRect.height_cm}
              fill="none"
              stroke={colors.accent2}
              strokeDasharray={`${8 / scale},${6 / scale}`}
              strokeWidth={1.5 / scale}
            />
            <Circle
              cx={selectedRect.x_cm + selectedRect.width_cm}
              cy={selectedRect.y_cm + selectedRect.height_cm}
              r={12 / scale}
              fill={colors.accent2}
              stroke={colors.bg}
              strokeWidth={2 / scale}
            />
          </>
        ) : null}
      </Svg>
    ) : null;

  return (
    <View style={[styles.wrap, flow && { flex: undefined, height: contentH * fitScale + 24 }]} onLayout={onLayout}>
      {editable ? (
        <View style={styles.editCanvas}>
          <View style={{ width: svgW, height: svgH }} {...panResponder.panHandlers}>
            {svg}
          </View>
          <View style={styles.editHint} pointerEvents="none">
            <Ionicons name="move-outline" size={14} color={colors.textDim} />
            <Text style={styles.editHintText}>
              {selected
                ? tr('Arrastra para mover, tira de la esquina para cambiar el tamaño', 'Drag to move, pull the corner to resize')
                : tr('Toca una habitación o un mueble', 'Tap a room or a piece of furniture')}
            </Text>
          </View>
        </View>
      ) : scale > 0 ? (
        <ScrollView
          style={styles.scrollY}
          contentContainerStyle={styles.middle}
          maximumZoomScale={1}
          showsVerticalScrollIndicator={false}
        >
          <ScrollView horizontal style={{ flexGrow: 0 }} showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingRight: 0 }}>
            <View style={{ width: svgW, height: svgH }}>{house}</View>
          </ScrollView>
        </ScrollView>
      ) : null}

      {!editable && !still && zoom === undefined ? <View style={styles.zoom}><PlanZoom value={zoomIdx} onChange={setZoomIdx} /></View> : null}
    </View>
  );
}

export function PlanZoom({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <View style={{ flexDirection: 'row' }}>
      <IconButton icon="remove" label={tr('Alejar', 'Zoom out')} disabled={value === 0} onPress={() => onChange(value - 1)} />
      <IconButton icon="add" label={tr('Acercar', 'Zoom in')} disabled={value === ZOOM_STEPS.length - 1} onPress={() => onChange(value + 1)} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colors.bg },
  scrollY: { flex: 1 },
  editCanvas: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  editHint: {
    position: 'absolute',
    bottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  editHintText: { color: colors.textDim, fontSize: type.f1 },
  zoom: { position: 'absolute', left: space(2), bottom: space(2), flexDirection: 'row', borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  middle: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 12 },
  room: { position: 'absolute', overflow: 'hidden', backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.line },
  roomNames: { position: 'absolute', overflow: 'hidden' },
  roomText: { position: 'absolute', left: 8, right: 8 },
  roomName: { color: colors.text, fontSize: type.f2, fontWeight: '600' },
  roomCount: { color: colors.textDim, fontSize: type.f1 },
  box: { position: 'absolute', overflow: 'hidden', alignItems: 'center', justifyContent: 'center', padding: 2, borderRadius: 2, backgroundColor: colors.key, borderWidth: 1, borderColor: colors.line },
  boxName: { color: colors.textMid, fontSize: type.f1, textAlign: 'center' },
});
