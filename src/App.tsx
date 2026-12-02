import { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  ClipboardList,
  Download,
  Settings,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { CaptureWorkspace } from './components/CaptureWorkspace';
import { ExportPanel } from './components/ExportPanel';
import { InventoryTable } from './components/InventoryTable';
import { SettingsPanel } from './components/SettingsPanel';
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_LETTER_EQUIVALENCES,
  DEFAULT_LINEA_RULES,
} from './data/aioCatalog';
import { consolidatePieces } from './engine/consolidator';
import { prewarmOcrWorker } from './services/scannerService';
import {
  clearAllPiecesAndPhotos,
  deletePiece,
  getAllPhotos,
  getAllPieces,
  loadAppSettings,
  loadLetterEquivalences,
  loadLineaRules,
  saveAppSettings,
  saveLetterEquivalences,
  saveLineaRules,
  savePhotoRecord,
  savePiece,
  savePiecesBulk,
} from './services/storageService';
import type {
  AppSettings,
  CapturedPiece,
  LetterSizeEquivalence,
  LineaRule,
  ProductPhotoRecord,
} from './types/inventory';

type ActiveTab = 'capture' | 'inventory' | 'export' | 'settings';

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('capture');
  const [pieces, setPieces] = useState<CapturedPiece[]>([]);
  const [photos, setPhotos] = useState<ProductPhotoRecord[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [lineaRules, setLineaRules] = useState<LineaRule[]>(DEFAULT_LINEA_RULES);
  const [letterEquivalences, setLetterEquivalences] = useState<LetterSizeEquivalence[]>(
    DEFAULT_LETTER_EQUIVALENCES,
  );
  const [loading, setLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const [loadedPieces, loadedPhotos, loadedSettings, loadedRules, loadedLetters] =
          await Promise.all([
            getAllPieces(),
            getAllPhotos(),
            loadAppSettings(),
            loadLineaRules(),
            loadLetterEquivalences(),
          ]);
        if (!active) return;
        setPieces(loadedPieces);
        setPhotos(loadedPhotos);
        setSettings(loadedSettings);
        setLineaRules(loadedRules);
        setLetterEquivalences(loadedLetters);
      } finally {
        if (active) setLoading(false);
      }
    };
    void init();

    // Prewarm local OCR worker softly in background
    const timer = setTimeout(() => {
      void prewarmOcrWorker();
    }, 1500);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);

  const consolidatedRows = useMemo(() => consolidatePieces(pieces), [pieces]);

  const photosByKey = useMemo(() => {
    const map = new Map<string, ProductPhotoRecord>();
    for (const p of photos) {
      map.set(p.photoKey, p);
    }
    return map;
  }, [photos]);

  const totalPiecesCount = useMemo(
    () => consolidatedRows.reduce((acc, r) => acc + r.totalExistencia, 0),
    [consolidatedRows],
  );

  const reviewCount = useMemo(
    () => consolidatedRows.filter((r) => r.needsReview).length,
    [consolidatedRows],
  );

  async function handleSavePiece(piece: CapturedPiece) {
    await savePiece(piece);
    setPieces((prev) => [piece, ...prev]);
  }

  async function handleUpdatePiece(piece: CapturedPiece) {
    await savePiece(piece);
    setPieces((prev) => prev.map((p) => (p.id === piece.id ? piece : p)));
  }

  async function handleDeletePiece(id: string) {
    await deletePiece(id);
    setPieces((prev) => prev.filter((p) => p.id !== id));
  }

  async function handleSavePhoto(photo: ProductPhotoRecord) {
    await savePhotoRecord(photo);
    setPhotos((prev) => {
      const filtered = prev.filter((p) => p.photoKey !== photo.photoKey);
      return [photo, ...filtered];
    });
  }

  async function handleImportPieces(imported: CapturedPiece[]) {
    await savePiecesBulk(imported);
    const refreshed = await getAllPieces();
    setPieces(refreshed);
  }

  async function handleClearSession() {
    await clearAllPiecesAndPhotos();
    setPieces([]);
    setPhotos([]);
  }

  async function handleSaveSettings(next: AppSettings) {
    await saveAppSettings(next);
    setSettings(next);
  }

  async function handleSaveRules(next: LineaRule[]) {
    await saveLineaRules(next);
    setLineaRules(next);
  }

  async function handleSaveLetters(next: LetterSizeEquivalence[]) {
    await saveLetterEquivalences(next);
    setLetterEquivalences(next);
  }

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    icon: typeof Camera;
    badge?: number;
  }> = [
    { id: 'capture', label: 'Captura', icon: Camera },
    {
      id: 'inventory',
      label: 'Inventario',
      icon: ClipboardList,
      badge: reviewCount > 0 ? reviewCount : undefined,
    },
    { id: 'export', label: 'Exportar', icon: Download },
    { id: 'settings', label: 'Reglas AIO', icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 md:pl-64">
      {/* Desktop Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col justify-between border-r border-slate-200 bg-slate-900 p-4 text-white md:flex">
        <div>
          <div className="flex items-center gap-2.5 px-2 py-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500 font-black text-slate-950">
              C26
            </div>
            <div>
              <div className="text-sm font-extrabold tracking-tight">CLAREMM 26</div>
              <div className="text-[11px] text-slate-400">Control de Estilos AIO</div>
            </div>
          </div>

          <nav className="mt-6 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-bold transition ${
                    active
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </span>
                  {item.badge !== undefined && (
                    <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-extrabold text-slate-950">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2 rounded-xl bg-slate-800/80 p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Estilos:</span>
            <span className="font-bold text-white">{consolidatedRows.length}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Piezas totales:</span>
            <span className="font-bold text-sky-400">{totalPiecesCount}</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Fotos .JPG (≤100KB):</span>
            <span className="font-bold text-emerald-400">{photos.length}</span>
          </div>
          <div className="mt-1 flex items-center gap-1.5 border-t border-slate-700 pt-2 text-[11px]">
            {isOnline ? (
              <>
                <Wifi className="h-3.5 w-3.5 text-emerald-400" />
                <span className="text-slate-300">Offline-First Activo</span>
              </>
            ) : (
              <>
                <WifiOff className="h-3.5 w-3.5 text-amber-400" />
                <span className="text-amber-300">Modo Sin Conexión</span>
              </>
            )}
          </div>
        </div>
      </aside>

      {/* Top Mobile Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 px-4 py-2.5 backdrop-blur md:px-6">
        <div className="mx-auto flex max-w-5xl items-center justify-between">
          <div className="flex items-center gap-2 md:hidden">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-xs font-black text-sky-400">
              C26
            </div>
            <div>
              <div className="text-sm font-extrabold leading-tight">CLAREMM 26</div>
              <div className="text-[10px] font-medium text-slate-500">
                {isOnline ? 'Local / Offline-first' : 'Sin red · Guardado local'}
              </div>
            </div>
          </div>

          <h1 className="hidden text-base font-extrabold text-slate-900 md:block">
            {activeTab === 'capture' && 'Captura Rápida de Etiquetas y Fotos'}
            {activeTab === 'inventory' && 'Inventario Consolidado (Hoja 1: Inventario Calzado)'}
            {activeTab === 'export' && 'Exportación Excel AIO y Carpeta de Fotos .JPG'}
            {activeTab === 'settings' && 'Catálogo Cerrado AIO y Configuración'}
          </h1>

          <div className="flex items-center gap-2 text-xs font-bold">
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-800">
              {consolidatedRows.length} estilos
            </span>
            <span className="rounded-full bg-sky-100 px-2.5 py-1 text-sky-900">
              {totalPiecesCount} pzas
            </span>
            <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-emerald-900">
              {photos.length} jpg
            </span>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-5xl px-3 py-4 sm:px-6">
        {loading ? (
          <div className="flex items-center justify-center py-20 text-sm font-semibold text-slate-500">
            Cargando base local de sesión...
          </div>
        ) : (
          <>
            {activeTab === 'capture' && (
              <CaptureWorkspace
                settings={settings}
                lineaRules={lineaRules}
                letterEquivalences={letterEquivalences}
                photosByKey={photosByKey}
                recentPieces={pieces}
                onSavePiece={handleSavePiece}
                onSavePhoto={handleSavePhoto}
              />
            )}

            {activeTab === 'inventory' && (
              <InventoryTable
                pieces={pieces}
                consolidatedRows={consolidatedRows}
                photosByKey={photosByKey}
                lineaRules={lineaRules}
                onDeletePiece={handleDeletePiece}
                onUpdatePiece={handleUpdatePiece}
                onSavePhoto={handleSavePhoto}
              />
            )}

            {activeTab === 'export' && (
              <ExportPanel
                consolidatedRows={consolidatedRows}
                photos={photos}
                settings={settings}
                onImportPieces={handleImportPieces}
                onClearSession={handleClearSession}
              />
            )}

            {activeTab === 'settings' && (
              <SettingsPanel
                settings={settings}
                lineaRules={lineaRules}
                letterEquivalences={letterEquivalences}
                onSaveSettings={handleSaveSettings}
                onSaveLineaRules={handleSaveRules}
                onSaveLetterEquivalences={handleSaveLetters}
              />
            )}
          </>
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-40 grid h-16 grid-cols-4 border-t border-slate-200 bg-white md:hidden">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${
                active ? 'text-sky-600' : 'text-slate-500'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span>{item.label}</span>
              {item.badge !== undefined && (
                <span className="absolute top-1.5 right-4 rounded-full bg-amber-500 px-1.5 text-[9px] font-extrabold text-white">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export default App;
