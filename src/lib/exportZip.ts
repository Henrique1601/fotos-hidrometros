import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import { db, Campaign, MeterRecord } from '../db/db';
import { isValidCondoUnit } from './towers';
import { campaignLabel } from './utils';
import { watermarkPhoto, formatWatermarkDate } from './watermark';

export interface NamedBlob {
  blob: Blob;
  name: string;
}

export interface ZipOptions {
  towerId?: string;
  watermark?: boolean;
}

export async function buildPhotosZip(
  campaign: Campaign,
  opts: ZipOptions = {},
): Promise<NamedBlob> {
  const all = await db.records
    .where('campaignId')
    .equals(campaign.id!)
    .and((r) => !!r.photo)
    .toArray();

  const uniqueMap = new Map<string, MeterRecord>();
  for (const r of all) {
    if (!isValidCondoUnit(r.towerId, r.aptCode)) continue;
    const key = `${r.towerId}:${r.aptCode}`;
    if (!uniqueMap.has(key)) {
      uniqueMap.set(key, r);
    }
  }

  const cleanAll = Array.from(uniqueMap.values());
  const records = opts.towerId ? cleanAll.filter((r) => r.towerId === opts.towerId) : cleanAll;

  const zip = new JSZip();
  for (const r of records) {
    const folder = zip.folder(`Torre ${r.towerId}`);
    if (!folder || !r.photo) continue;
    if (opts.watermark) {
      const label = `${r.aptCode} · ${formatWatermarkDate(r.capturedAt)}`;
      const watermarked = await watermarkPhoto(r.photo, label);
      folder.file(`${r.towerId}-${r.aptCode}.jpg`, await watermarked.arrayBuffer());
    } else {
      folder.file(`${r.towerId}-${r.aptCode}.jpg`, await r.photo.arrayBuffer());
    }
  }
  const blob = await zip.generateAsync({ type: 'blob' });
  const baseName = campaignLabel(campaign.name, campaign.month, campaign.year);
  const name = opts.towerId ? `${baseName} · Torre ${opts.towerId}` : baseName;
  return { blob, name: `${name}-fotos.zip` };
}

export async function exportPhotosZip(campaign: Campaign, opts: ZipOptions = {}): Promise<void> {
  const { blob, name } = await buildPhotosZip(campaign, opts);
  saveAs(blob, name);
}
