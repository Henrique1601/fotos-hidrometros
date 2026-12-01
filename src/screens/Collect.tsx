import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { ArrowLeft, ArrowRight, Check, Filter, Keyboard, Loader2, Lock, ScanText, Search, Trophy } from 'lucide-react';
import { db } from '../db/db';
import { resetRecord, updateCampaign } from '../db/records';
import { batchRecognizeMeters } from '../lib/ocr';
import { aptCode, floorSequence, SIDE_ORDER, Side, towerById, UnitRef } from '../lib/towers';
import { campaignLabel, pad2 } from '../lib/utils';
import { calculateMeasurementStats, formatDuration, formatPace } from '../lib/measurementStats';
import GlassCard from '../components/GlassCard';
import ProgressRing from '../components/ProgressRing';
import AptButton from '../components/AptButton';
import CameraOverlay from '../components/CameraOverlay';
import ConfirmModal from '../components/ConfirmModal';
import ShortcutsModal from '../components/ShortcutsModal';
import { Screen } from '../nav';

interface Props {
  campaignId: number;
  towerId?: string;
  floor?: number;
  aptCode?: string;
  go: (s: Screen) => void;
  toast: (m: string) => void;
}

export default function Collect({
  campaignId,
  towerId: initialTower,
  floor: initialFloor,
  aptCode: initialApt,
  go,
  toast,
}: Props) {
  const [towerId, setTowerId] = useState(initialTower ?? 'A');
  const [floor, setFloor] = useState(initialFloor ?? 25);
  const [camApt, setCamApt] = useState<UnitRef | null>(null);
  const [onlyPending, setOnlyPending] = useState(false);
  const [jump, setJump] = useState('');
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchProgress, setBatchProgress] = useState({ done: 0, total: 0 });
  const [deleteTarget, setDeleteTarget] = useState<UnitRef | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [unlockModalOpen, setUnlockModalOpen] = useState(false);

  const initialMountRef = useRef(true);
  const campaign = useLiveQuery(() => db.campaigns.get(campaignId), [campaignId]);
  const isLocked = campaign?.status === 'done';
  const tower = useMemo(() => towerById(towerId), [towerId]);
  const records =
    useLiveQuery(() => db.records.where('campaignId').equals(campaignId).toArray(), [campaignId]) ?? [];
  const towerRecords = useMemo(() => records.filter((r) => r.towerId === towerId), [records, towerId]);

  const photoSet = useMemo(
    () => new Set(towerRecords.filter((r) => r.photo).map((r) => r.aptCode)),
    [towerRecords],
  );
  const indexSet = useMemo(
    () => new Set(towerRecords.filter((r) => r.index !== null && r.index !== undefined).map((r) => r.aptCode)),
    [towerRecords],
  );

  const total = useMemo(() => tower.floors.reduce((a, f) => a + f.units.length, 0), [tower]);
  const photosCount = photoSet.size;
  const towerStats = useMemo(() => calculateMeasurementStats(towerRecords), [towerRecords]);

  const floorComplete = useMemo(() => {
    const floorCfg = tower.floors.find((f) => f.floor === floor);
    return floorCfg ? floorCfg.units.every((u) => photoSet.has(aptCode(floor, u))) : false;
  }, [tower, floor, photoSet]);

  const camPrev = useMemo(() => {
    if (!camApt) return null;
    const seq = floorSequence(tower);
    const idx = seq.findIndex((u) => u.aptCode === camApt.aptCode);
    return idx > 0 ? seq[idx - 1] : null;
  }, [camApt, tower]);

  useEffect(() => {
    if (initialMountRef.current) {
      initialMountRef.current = false;
      if (initialFloor) {
        setFloor(initialFloor);
      } else {
        const defaultFloor =
          tower.floors.find((f) => f.units.some((u) => !photoSet.has(aptCode(f.floor, u))))?.floor ??
          tower.floors[0].floor;
        setFloor(defaultFloor);
      }
      if (initialApt) {
        const target = floorSequence(tower).find((u) => u.aptCode === initialApt);
        if (target) setCamApt(target);
      }
      return;
    }
    const defaultFloor =
      tower.floors.find((f) => f.units.some((u) => !photoSet.has(aptCode(f.floor, u))))?.floor ??
      tower.floors[0].floor;
    setFloor(defaultFloor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [towerId]);

  useEffect(() => {
    if (!campaign) return;
    db.campaigns.update(campaignId, {
      lastTower: towerId,
      lastFloor: floor,
      lastApt: camApt?.aptCode,
    });
  }, [towerId, floor, camApt, campaignId, campaign]);

  const columnApts = useCallback(
    (side: Side): UnitRef[] => {
      const floorCfg = tower.floors.find((f) => f.floor === floor);
      if (!floorCfg) return [];
      return SIDE_ORDER[side]
        .filter((u) => floorCfg.units.includes(u))
        .map((u) => ({ floor, unit: u, aptCode: aptCode(floor, u), side }));
    },
    [tower, floor],
  );

  const colRef = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      if (!colRef.current) return;
      gsap.fromTo(
        '.apt-btn',
        { opacity: 0.72, scale: 0.97 },
        { opacity: 1, scale: 1, stagger: 0.008, duration: 0.12, ease: 'power2.out', clearProps: 'transform,opacity' },
      );
    },
    { dependencies: [floor, towerId], scope: colRef },
  );

  const prevApt = useMemo((): UnitRef | null => {
    if (!camApt) return null;
    const seq = floorSequence(tower);
    const idx = seq.findIndex((u) => u.aptCode === camApt.aptCode);
    if (idx <= 0) return null;
    return seq[idx - 1];
  }, [tower, camApt]);

  const nextApt = useMemo((): UnitRef | null => {
    if (!camApt) return null;
    const seq = floorSequence(tower);
    const idx = seq.findIndex((u) => u.aptCode === camApt.aptCode);
    if (idx < 0 || idx >= seq.length - 1) return null;
    return seq[idx + 1];
  }, [tower, camApt]);

  const handleSaved = (ocrIndex?: number) => {
    const next = nextApt;
    if (!next) {
      toast(
        ocrIndex !== null && ocrIndex !== undefined
          ? `Foto salva! OCR: ${ocrIndex}. Torre ${towerId} concluída!`
          : `Foto salva! Torre ${towerId} concluída!`,
      );
      setCamApt(null);
      return;
    }
    toast(
      ocrIndex !== null && ocrIndex !== undefined
        ? `Salvo (OCR ${ocrIndex}) → Ap ${next.aptCode}`
        : `Salvo → Ap ${next.aptCode}`,
    );
    if (next.floor !== floor) setFloor(next.floor);
    setCamApt(next);
  };

  const handlePrev = () => {
    if (!prevApt) return;
    if (prevApt.floor !== floor) setFloor(prevApt.floor);
    setCamApt(prevApt);
  };

  const handleJump = (e: FormEvent) => {
    e.preventDefault();
    const query = jump.trim();
    if (!query) return;
    const target = floorSequence(tower).find((u) => u.aptCode === query);
    if (target) {
      setFloor(target.floor);
      setCamApt(target);
      setJump('');
    } else {
      toast(`Apt ${query} não encontrado na Torre ${towerId}.`);
    }
  };

  const handleAptTap = (a: UnitRef) => {
    if (isLocked && !photoSet.has(a.aptCode)) {
      toast('Medição concluída e bloqueada. Reabra a medição para fotografar.');
      return;
    }
    setCamApt(a);
  };

  const handleDeletePhoto = async () => {
    if (!deleteTarget) return;
    if (isLocked) {
      toast('Medição concluída e bloqueada contra alterações.');
      setDeleteTarget(null);
      return;
    }
    await resetRecord(campaignId, towerId, deleteTarget.aptCode);
    toast(`Foto do ap ${deleteTarget.aptCode} removida.`);
    setDeleteTarget(null);
  };

  const handleBatchOcr = async () => {
    if (isLocked) {
      toast('Medição concluída e bloqueada. Reabra para executar OCR.');
      return;
    }
    const photosToOcr = towerRecords
      .filter((r) => r.photo && (r.index === null || r.index === undefined))
      .map((r) => ({ aptCode: r.aptCode, photo: r.photo! }));

    if (photosToOcr.length === 0) {
      toast('Nenhuma foto pendente de OCR nesta torre.');
      return;
    }

    setBatchBusy(true);
    setBatchProgress({ done: 0, total: photosToOcr.length });
    try {
      const results = await batchRecognizeMeters(photosToOcr, (done, total) => {
        setBatchProgress({ done, total });
      });
      let saved = 0;
      for (const res of results) {
        if (res.result.value !== null) {
          const rec = towerRecords.find((r) => r.aptCode === res.aptCode);
          if (rec?.id) {
            await db.records.update(rec.id, {
              index: res.result.value,
              indexedAt: Date.now(),
              updatedAt: Date.now(),
            });
            saved++;
          }
        }
      }
      toast(`OCR em lote: ${saved}/${photosToOcr.length} índices identificados.`);
    } catch (e) {
      console.warn('Batch OCR error:', e);
      toast('Erro no OCR em lote.');
    } finally {
      setBatchBusy(false);
      setBatchProgress({ done: 0, total: 0 });
    }
  };

  useEffect(() => {
    if (camApt) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA') return;

      if (e.key === '?' || e.key === 'F1') {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }

      if (e.key === 'Escape') {
        if (shortcutsOpen) {
          e.preventDefault();
          setShortcutsOpen(false);
          return;
        }
        if (deleteTarget) {
          e.preventDefault();
          setDeleteTarget(null);
          return;
        }
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        const maxFloor = towerId === 'H' ? 24 : 25;
        setFloor((f) => Math.min(maxFloor, f + 1));
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setFloor((f) => Math.max(3, f - 1));
      } else if (e.key === '[') {
        e.preventDefault();
        const towerIds = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
        const idx = towerIds.indexOf(towerId);
        if (idx > 0) setTowerId(towerIds[idx - 1]);
      } else if (e.key === ']') {
        e.preventDefault();
        const towerIds = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
        const idx = towerIds.indexOf(towerId);
        if (idx < towerIds.length - 1) setTowerId(towerIds[idx + 1]);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [camApt, towerId, shortcutsOpen, deleteTarget]);

  return (
    <div>
      <header className="app-header">
        <button className="icon-btn glass" onClick={() => go({ name: 'home' })} aria-label="Voltar">
          <ArrowLeft size={22} />
        </button>
        <div className="header-center">
          <h2 className="header-title">
            {campaign ? campaignLabel(campaign.name, campaign.month, campaign.year) : ''}
          </h2>
          <span className="header-sub">
            {photosCount}/{total} fotos {towerStats.activeTimeMs > 0 ? `· ⏱️ ${formatDuration(towerStats.activeTimeMs)} (${formatPace(towerStats.avgSecondsPerPhoto)})` : ''}
          </span>
        </div>
        <div className="iv-header-actions" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            className="icon-btn glass"
            onClick={() => setShortcutsOpen(true)}
            aria-label="Atalhos de teclado (?)"
            title="Atalhos de teclado (?)"
          >
            <Keyboard size={18} />
          </button>
          <ProgressRing value={photosCount / total} size={40} stroke={4} />
        </div>
      </header>

      {isLocked && (
        <div className="campaign-locked-banner gs-home-item">
          <div className="campaign-locked-info">
            <Lock size={16} />
            <span>Medição Concluída (Bloqueada) · Fotos protegidas contra alterações</span>
          </div>
          <button className="btn-ghost btn-sm" onClick={() => setUnlockModalOpen(true)}>
            Reabrir
          </button>
        </div>
      )}

      <div className="chip-row">
        {['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((id) => (
          <button
            key={id}
            className={`chip${id === towerId ? ' chip-active' : ''}`}
            onClick={() => setTowerId(id)}
            aria-label={`Torre ${id}`}
          >
            {id}
          </button>
        ))}
      </div>

      <div className="chip-row floors">
        {tower.floors.map((f) => {
          const done = f.units.every((u) => photoSet.has(aptCode(f.floor, u)));
          return (
            <button
              key={f.floor}
              className={`chip floor-chip${f.floor === floor ? ' chip-active' : ''}${done ? ' chip-done' : ''}`}
              onClick={() => setFloor(f.floor)}
            >
              {done && <Check size={10} aria-hidden />}
              {pad2(f.floor)}
            </button>
          );
        })}
      </div>

      <form className="apt-jump" onSubmit={handleJump} role="search">
        <Search size={16} aria-hidden="true" />
        <input
          value={jump}
          onChange={(e) => setJump(e.target.value)}
          placeholder="Ir para apt (ex.: 258)"
          inputMode="numeric"
          autoComplete="off"
          aria-label="Buscar apartamento"
        />
      </form>

      <div className="collect-toolbar">
        <button
          className={`btn-ghost ${onlyPending ? 'btn-ghost-active' : ''}`}
          onClick={() => setOnlyPending(!onlyPending)}
          aria-label={onlyPending ? 'Mostrar todos os apartamentos' : 'Mostrar apenas pendentes'}
        >
          <Filter size={16} /> {onlyPending ? 'Só pendentes' : 'Todos'}
        </button>
        <button
          className="btn-ghost"
          onClick={() => void handleBatchOcr()}
          disabled={batchBusy}
        >
          {batchBusy ? <Loader2 size={16} className="spin" /> : <ScanText size={16} />}
          {batchBusy ? `OCR ${batchProgress.done}/${batchProgress.total}` : 'OCR em lote'}
        </button>
        <button
          className="btn-ghost"
          onClick={() => go({ name: 'indices', campaignId })}
        >
          <ScanText size={16} /> Preencher índices
        </button>
      </div>

      <div className="floor-heading">
        <h3 className="display-small">Andar {pad2(floor)}</h3>
        {floorComplete && (
          <span className="done-pill">
            <Check size={12} /> Completo
          </span>
        )}
      </div>

      <div className="columns" ref={colRef}>
        <div className="column">
          <div className="column-header left">
            <span className="side-arrow">
              <ArrowLeft size={14} />
            </span>
            Esquerda
            <span className="column-count">
              {columnApts('left').filter((a) => photoSet.has(a.aptCode)).length}/
              {columnApts('left').length}
            </span>
          </div>
          <div className="column-grid">
            {columnApts('left')
              .filter((a) => !onlyPending || !photoSet.has(a.aptCode))
              .map((a) => (
                <AptButton
                  key={a.aptCode}
                  apt={a}
                  hasPhoto={photoSet.has(a.aptCode)}
                  hasIndex={indexSet.has(a.aptCode)}
                  photo={towerRecords.find((r) => r.aptCode === a.aptCode)?.photo}
                  onTap={() => handleAptTap(a)}
                  onDelete={isLocked ? undefined : () => setDeleteTarget(a)}
                  onHistory={() => go({ name: 'history', towerId, aptCode: a.aptCode })}
                />
              ))}
          </div>
        </div>

        <div className="column">
          <div className="column-header right">
            <span className="side-arrow">
              <ArrowRight size={14} />
            </span>
            Direita
            <span className="column-count">
              {columnApts('right').filter((a) => photoSet.has(a.aptCode)).length}/
              {columnApts('right').length}
            </span>
          </div>
          <div className="column-grid">
            {columnApts('right')
              .filter((a) => !onlyPending || !photoSet.has(a.aptCode))
              .map((a) => (
                <AptButton
                  key={a.aptCode}
                  apt={a}
                  hasPhoto={photoSet.has(a.aptCode)}
                  hasIndex={indexSet.has(a.aptCode)}
                  photo={towerRecords.find((r) => r.aptCode === a.aptCode)?.photo}
                  onTap={() => handleAptTap(a)}
                  onDelete={isLocked ? undefined : () => setDeleteTarget(a)}
                  onHistory={() => go({ name: 'history', towerId, aptCode: a.aptCode })}
                />
              ))}
          </div>
        </div>
      </div>

      {photosCount === total && (
        <GlassCard className="done-banner">
          <Trophy size={22} />
          <span>Torre {towerId} 100% fotografada!</span>
        </GlassCard>
      )}

      {camApt && (
        <CameraOverlay
          campaignId={campaignId}
          towerId={towerId}
          apt={camApt}
          initialPhoto={towerRecords.find((r) => r.aptCode === camApt.aptCode)?.photo}
          readOnly={isLocked}
          onPrev={camPrev ? handlePrev : undefined}
          onSaved={(ocr) => void handleSaved(ocr)}
          onClose={() => setCamApt(null)}
          toast={toast}
        />
      )}

      <ConfirmModal
        open={!!deleteTarget}
        title="Remover foto?"
        message={`Remover a foto e o índice do apartamento ${deleteTarget?.aptCode}?`}
        danger
        confirmLabel="Remover"
        onConfirm={() => void handleDeletePhoto()}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmModal
        open={unlockModalOpen}
        title="Reabrir medição?"
        message="Deseja reabrir esta medição para edição? Você poderá capturar novas fotos e alterar registros novamente."
        confirmLabel="Reabrir"
        onConfirm={async () => {
          await updateCampaign(campaignId, { status: 'collecting' });
          toast('Medição reaberta para edição.');
          setUnlockModalOpen(false);
        }}
        onCancel={() => setUnlockModalOpen(false)}
      />

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}
