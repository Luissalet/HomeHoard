import { Platform } from 'react-native';
import QRCode from 'qrcode';
import * as Print from 'expo-print';
import { getServerSync } from '../db/serverSync';
import { english, tr } from '../i18n';
import { labelUrl, type LabelKind } from './qrPayload';

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
}

/** Con el ordenador delante, la página de etiquetas (hojas, tamaños, impresora 3D); sin él, un QR que solo abre esta app. */
export async function printLabel(kind: LabelKind, id: string, name: string, location: string): Promise<void> {
  const sync = Platform.OS === 'web' ? getServerSync()?.status : undefined;
  if (sync?.mode === 'online') {
    window.location.assign(`${sync.base || ''}/etiquetas?de=${kind}:${encodeURIComponent(id)}`);
    return;
  }
  // Open synchronously before the QR promise, so web popup blockers allow it.
  const page = Platform.OS === 'web' ? window.open('', '_blank') : null;
  if (Platform.OS === 'web' && !page) throw new Error(tr('Permite abrir la ventana de impresión.', 'Allow the print window to open.'));
  try {
    const url = labelUrl(kind, id);
    const svg = await QRCode.toString(url, { type: 'svg', errorCorrectionLevel: 'M', margin: 4, width: 320 });
    const html = `<!doctype html><html lang="${english ? 'en' : 'es'}"><head><meta charset="utf-8"><title>${tr('Etiqueta', 'Label')} ${escapeHtml(name)}</title>
<style>@page{size:A4;margin:15mm}body{font:16px system-ui,sans-serif;color:#111}.label{border:1px solid #aaa;border-radius:12px;padding:20px;width:90mm;min-height:52mm;display:flex;align-items:center;gap:16px;break-inside:avoid}svg{width:38mm;height:38mm;flex:none}.name{font-size:20px;font-weight:700;overflow-wrap:anywhere}.location{margin-top:8px;color:#444;overflow-wrap:anywhere}.hint{font-size:11px;color:#666;margin-top:9px}</style></head><body>
<div class="label">${svg}<div><div class="name">${escapeHtml(name)}</div><div class="location">${escapeHtml(location)}</div><div class="hint">${tr('Escanea con HomeHoard', 'Scan with HomeHoard')}</div></div></div></body></html>`;
    if (page) {
      page.onload = () => page.print();
      page.document.open();
      page.document.write(html);
      page.document.close();
    } else {
      await Print.printAsync({ html });
    }
  } catch (error) {
    page?.close();
    throw error;
  }
}
