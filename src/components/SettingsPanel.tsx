import { useState } from 'react';
import { Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_LETTER_EQUIVALENCES,
  DEFAULT_LINEA_RULES,
} from '../data/aioCatalog';
import {
  SIZE_COLUMNS,
  type AppSettings,
  type LetterSizeEquivalence,
  type LineaCategoryGroup,
  type LineaRule,
  type SizeColumn,
} from '../types/inventory';

interface SettingsPanelProps {
  settings: AppSettings;
  lineaRules: LineaRule[];
  letterEquivalences: LetterSizeEquivalence[];
  onSaveSettings: (s: AppSettings) => Promise<void>;
  onSaveLineaRules: (rules: LineaRule[]) => Promise<void>;
  onSaveLetterEquivalences: (eqs: LetterSizeEquivalence[]) => Promise<void>;
}

export function SettingsPanel({
  settings,
  lineaRules,
  letterEquivalences,
  onSaveSettings,
  onSaveLineaRules,
  onSaveLetterEquivalences,
}: SettingsPanelProps) {
  const [localSettings, setLocalSettings] = useState<AppSettings>(settings);
  const [brandsText, setBrandsText] = useState(settings.knownBrands.join(', '));
  const [materialsText, setMaterialsText] = useState(settings.knownMaterials.join(', '));
  const [sublineasText, setSublineasText] = useState(settings.knownSublineas.join(', '));
  const [savedNotice, setSavedNotice] = useState('');

  // New Linea rule form
  const [newLinea, setNewLinea] = useState('');
  const [newCorrida, setNewCorrida] = useState('');
  const [newMin, setNewMin] = useState('0');
  const [newMax, setNewMax] = useState('16');
  const [newInc, setNewInc] = useState('1');
  const [newGroup, setNewGroup] = useState<LineaCategoryGroup>('ROPA_DAMA');
  const [newClasif, setNewClasif] = useState('DAMA');
  const [newAcceptsLetters, setNewAcceptsLetters] = useState(false);

  async function handleSaveGeneralSettings() {
    const updated: AppSettings = {
      ...localSettings,
      knownBrands: brandsText
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean),
      knownMaterials: materialsText
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean),
      knownSublineas: sublineasText
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean),
    };
    await onSaveSettings(updated);
    setSavedNotice('Configuración general guardada.');
    setTimeout(() => setSavedNotice(''), 2500);
  }

  async function handleAddRule() {
    if (!newLinea.trim() || !newCorrida.trim()) return;
    const min = Number(newMin) || 0;
    const max = Number(newMax) || 1;
    const inc = Number(newInc) || 1;
    const rule: LineaRule = {
      id: `custom-${Date.now()}`,
      linea: newLinea.trim(), // keep exact spelling entered by user
      corridaText: newCorrida.trim(),
      minSize: min,
      maxSize: max,
      increment: inc,
      categoryGroup: newGroup,
      departamentoDefault: localSettings.departamentoDefault || 'CALZADO',
      clasificacionDefault: newClasif.trim().toUpperCase() || 'DAMA',
      sublineaHints: [],
      brandHints: [],
      acceptsLetterSizes: newAcceptsLetters,
      isSingleSize: min === 1 && max === 1,
      priorityWeight: 18,
    };
    await onSaveLineaRules([...lineaRules, rule]);
    setNewLinea('');
    setNewCorrida('');
    setSavedNotice('Nueva Línea/Corrida agregada al diccionario AIO.');
    setTimeout(() => setSavedNotice(''), 2500);
  }

  async function handleDeleteRule(id: string) {
    await onSaveLineaRules(lineaRules.filter((r) => r.id !== id));
  }

  async function handleUpdateRuleCorrida(id: string, field: keyof LineaRule, value: unknown) {
    const next = lineaRules.map((r) => (r.id === id ? { ...r, [field]: value } : r));
    await onSaveLineaRules(next);
  }

  async function handleUpdateLetterTarget(letter: string, targetColumn: SizeColumn) {
    const next = letterEquivalences.map((eq) =>
      eq.letter === letter ? { ...eq, targetColumn } : eq,
    );
    await onSaveLetterEquivalences(next);
  }

  return (
    <div className="space-y-5 pb-20">
      {savedNotice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-900">
          {savedNotice}
        </div>
      )}

      {/* Operational Defaults & Dictionaries */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-extrabold text-slate-900 uppercase">
            Parámetros de Plantilla AIO y OCR Local
          </h2>
          <button
            type="button"
            onClick={() => {
              setLocalSettings(DEFAULT_APP_SETTINGS);
              setBrandsText(DEFAULT_APP_SETTINGS.knownBrands.join(', '));
              setMaterialsText(DEFAULT_APP_SETTINGS.knownMaterials.join(', '));
              setSublineasText(DEFAULT_APP_SETTINGS.knownSublineas.join(', '));
            }}
            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-800"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restaurar valores
          </button>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Temporada</label>
            <input
              type="text"
              value={localSettings.temporadaDefault}
              onChange={(e) =>
                setLocalSettings({ ...localSettings, temporadaDefault: e.target.value.toUpperCase() })
              }
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Departamento</label>
            <input
              type="text"
              value={localSettings.departamentoDefault}
              onChange={(e) =>
                setLocalSettings({
                  ...localSettings,
                  departamentoDefault: e.target.value.toUpperCase(),
                })
              }
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Prefijo Fecha (Obs.)
            </label>
            <input
              type="text"
              value={localSettings.observacionesDatePrefix}
              onChange={(e) =>
                setLocalSettings({ ...localSettings, observacionesDatePrefix: e.target.value })
              }
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
            />
          </div>
        </div>

        <div className="mt-3 grid gap-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Marcas conocidas (para separar &lt;ACABADO&gt;&lt;MARCA&gt;)
            </label>
            <input
              type="text"
              value={brandsText}
              onChange={(e) => setBrandsText(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Acabados / Materiales conocidos
            </label>
            <input
              type="text"
              value={materialsText}
              onChange={(e) => setMaterialsText(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Sublíneas conocidas
            </label>
            <input
              type="text"
              value={sublineasText}
              onChange={(e) => setSublineasText(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium"
            />
          </div>
        </div>

        <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <label className="flex items-center gap-2 text-xs font-bold text-slate-800">
            <input
              type="checkbox"
              checked={localSettings.useLocalOcrEndpoint}
              onChange={(e) =>
                setLocalSettings({ ...localSettings, useLocalOcrEndpoint: e.target.checked })
              }
            />
            Usar servidor OCR opcional en red local (LAN) antes de Tesseract integrado
          </label>
          {localSettings.useLocalOcrEndpoint && (
            <input
              type="text"
              value={localSettings.localOcrEndpoint}
              onChange={(e) =>
                setLocalSettings({ ...localSettings, localOcrEndpoint: e.target.value })
              }
              placeholder="http://192.168.1.50:8765/ocr"
              className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs"
            />
          )}
        </div>

        <button
          type="button"
          onClick={() => void handleSaveGeneralSettings()}
          className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800"
        >
          <Save className="h-3.5 w-3.5" />
          Guardar Parámetros
        </button>
      </section>

      {/* Letter Size Equivalences */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-extrabold text-slate-900 uppercase">
            Equivalencia de Tallas en Letra → Columna Excel
          </h2>
          <button
            type="button"
            onClick={() => void onSaveLetterEquivalences(DEFAULT_LETTER_EQUIVALENCES)}
            className="text-xs font-semibold text-slate-500 hover:text-slate-800"
          >
            Restaurar letras
          </button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {letterEquivalences.map((eq) => (
            <div key={eq.letter} className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
              <div className="text-sm font-extrabold text-slate-900">{eq.letter}</div>
              <div className="truncate text-[10px] text-slate-500">{eq.aliases.join(', ')}</div>
              <select
                value={eq.targetColumn}
                onChange={(e) =>
                  void handleUpdateLetterTarget(eq.letter, e.target.value as SizeColumn)
                }
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-1.5 py-1 text-xs font-bold"
              >
                {SIZE_COLUMNS.map((sc) => (
                  <option key={sc} value={sc}>
                    Col {sc}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
      </section>

      {/* Closed Dictionary of AIO Linea & Corrida Rules */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-extrabold text-slate-900 uppercase">
              Diccionario Cerrado AIO: Líneas y Corridas ({lineaRules.length})
            </h2>
            <p className="text-xs text-slate-500">
              Edita o agrega nuevas Líneas y sus rangos (Del, Al, Incremento) sin tocar código.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void onSaveLineaRules(DEFAULT_LINEA_RULES)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restaurar Catálogo AIO
          </button>
        </div>

        {/* Add new rule form */}
        <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-sky-200 bg-sky-50/60 p-3 sm:grid-cols-6">
          <input
            type="text"
            value={newLinea}
            onChange={(e) => setNewLinea(e.target.value)}
            placeholder="Línea exacta AIO"
            className="col-span-2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold"
          />
          <input
            type="text"
            value={newCorrida}
            onChange={(e) => setNewCorrida(e.target.value)}
            placeholder="Ej. 0.0 al 16.0 inc 2.0"
            className="col-span-2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
          <input
            type="number"
            value={newMin}
            onChange={(e) => setNewMin(e.target.value)}
            placeholder="Del"
            className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
          />
          <input
            type="number"
            value={newMax}
            onChange={(e) => setNewMax(e.target.value)}
            placeholder="Al"
            className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
          />
          <input
            type="number"
            step="0.5"
            value={newInc}
            onChange={(e) => setNewInc(e.target.value)}
            placeholder="Inc"
            className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
          />
          <select
            value={newGroup}
            onChange={(e) => setNewGroup(e.target.value as LineaCategoryGroup)}
            className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
          >
            <option value="ROPA_DAMA">Ropa Dama</option>
            <option value="PANTALON_DAMA">Pantalón Dama</option>
            <option value="ROPA_CABALLERO">Ropa Caballero</option>
            <option value="ROPA_NINA">Ropa Niña</option>
            <option value="GENERALES">Generales / Acc.</option>
          </select>
          <input
            type="text"
            value={newClasif}
            onChange={(e) => setNewClasif(e.target.value.toUpperCase())}
            placeholder="Clasif (DAMA)"
            className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
          />
          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={newAcceptsLetters}
              onChange={(e) => setNewAcceptsLetters(e.target.checked)}
            />
            Acepta Letras
          </label>
          <button
            type="button"
            onClick={() => void handleAddRule()}
            className="col-span-2 inline-flex items-center justify-center gap-1 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-700 sm:col-span-1"
          >
            <Plus className="h-3.5 w-3.5" />
            Agregar
          </button>
        </div>

        {/* Editable Rules Table */}
        <div className="mt-3 max-h-96 overflow-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead className="sticky top-0 bg-slate-100 text-slate-700">
              <tr>
                <th className="px-2.5 py-2">Línea AIO (Exacta)</th>
                <th className="px-2.5 py-2">Corrida de tallas</th>
                <th className="px-2 py-2 text-center">Del</th>
                <th className="px-2 py-2 text-center">Al</th>
                <th className="px-2 py-2 text-center">Inc</th>
                <th className="px-2 py-2 text-center">Letras</th>
                <th className="px-2 py-2 text-right">Quitar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lineaRules.map((rule) => (
                <tr key={rule.id} className="hover:bg-slate-50">
                  <td className="px-2.5 py-1.5">
                    <input
                      type="text"
                      value={rule.linea}
                      onChange={(e) =>
                        void handleUpdateRuleCorrida(rule.id, 'linea', e.target.value)
                      }
                      className="w-full rounded border border-transparent bg-transparent px-1 py-0.5 font-bold hover:border-slate-200 focus:border-sky-400 focus:bg-white focus:outline-none"
                    />
                  </td>
                  <td className="px-2.5 py-1.5">
                    <input
                      type="text"
                      value={rule.corridaText}
                      onChange={(e) =>
                        void handleUpdateRuleCorrida(rule.id, 'corridaText', e.target.value)
                      }
                      className="w-full rounded border border-transparent bg-transparent px-1 py-0.5 font-mono text-[11px] hover:border-slate-200 focus:border-sky-400 focus:bg-white focus:outline-none"
                    />
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <input
                      type="number"
                      value={rule.minSize}
                      onChange={(e) =>
                        void handleUpdateRuleCorrida(rule.id, 'minSize', Number(e.target.value))
                      }
                      className="w-12 rounded border border-slate-200 px-1 py-0.5 text-center"
                    />
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <input
                      type="number"
                      value={rule.maxSize}
                      onChange={(e) =>
                        void handleUpdateRuleCorrida(rule.id, 'maxSize', Number(e.target.value))
                      }
                      className="w-12 rounded border border-slate-200 px-1 py-0.5 text-center"
                    />
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <input
                      type="number"
                      step="0.5"
                      value={rule.increment}
                      onChange={(e) =>
                        void handleUpdateRuleCorrida(rule.id, 'increment', Number(e.target.value))
                      }
                      className="w-12 rounded border border-slate-200 px-1 py-0.5 text-center"
                    />
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <input
                      type="checkbox"
                      checked={rule.acceptsLetterSizes}
                      onChange={(e) =>
                        void handleUpdateRuleCorrida(
                          rule.id,
                          'acceptsLetterSizes',
                          e.target.checked,
                        )
                      }
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <button
                      type="button"
                      onClick={() => void handleDeleteRule(rule.id)}
                      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
