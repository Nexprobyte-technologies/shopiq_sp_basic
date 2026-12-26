import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bluetooth,
  Barcode,
  Cable,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  Minus,
  PackagePlus,
  Plus,
  Printer,
  Receipt,
  Search,
  Trash2,
  Unplug,
  Upload,
  Usb,
  X,
} from 'lucide-react';
import { formatINR } from '../shared/catalog.ts';
import {
  downloadBarcodePng,
  downloadBarcodeSvg,
  isCode128Valid,
} from '../lib/code128.ts';
import {
  buildDefaultLabelConfig,
  buildLabelSheetHtml,
  clampNumber,
  getLabelBarcodeGeometry,
  openLabelPrintPage,
  P58D_PRINTER,
  printHtmlDocument,
  type LabelPrintConfig,
} from '../lib/labelPrint.ts';
import { useP58DPrinter } from '../hooks/useP58DPrinter.ts';
import { BarcodeSvg } from './BarcodeSvg.tsx';
import type { Product, StoreSettings } from '../types/shopiq.ts';

interface ImportedInvoiceRow {
  name: string;
  category: string;
  price: number;
  gst: number;
  stock: number;
  barcode: string;
}

interface InventoryViewProps {
  domainLabel: string;
  settings: StoreSettings;
  products: Product[];
  globalSearch: string;
  uploadModalOpen: boolean;
  onSetUploadModalOpen: (open: boolean) => void;
  onCreateProduct: (payload: {
    name: string;
    category: string;
    price: number;
    gst: number;
    stock: number;
    barcode: string;
    size?: string;
    color?: string;
  }) => Promise<void>;
  onUpdateProduct: (productId: number, payload: {
    name: string;
    category: string;
    price: number;
    gst: number;
    stock: number;
    barcode: string;
    size?: string;
    color?: string;
  }) => Promise<void>;
  onAdjustStock: (productId: number, delta: number) => Promise<void>;
  onDeleteProduct: (productId: number) => Promise<void>;
  onBulkDeleteProducts: (ids: number[]) => Promise<void>;
  onImportProducts: (items: ImportedInvoiceRow[]) => Promise<{ createdCount: number; updatedCount: number }>;
  onBillProduct: (product: Product) => void;
}

interface LabelItemState {
  product: Product;
  qty: number;
}

export const InventoryView: React.FC<InventoryViewProps> = ({
  domainLabel,
  settings,
  products,
  globalSearch,
  uploadModalOpen,
  onSetUploadModalOpen,
  onCreateProduct,
  onUpdateProduct,
  onAdjustStock,
  onDeleteProduct,
  onBulkDeleteProducts,
  onImportProducts,
  onBillProduct,
}) => {
  const [filterCat, setFilterCat] = useState('All');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  // Add Product state
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState('General');
  const [newPrice, setNewPrice] = useState('');
  const [newGst, setNewGst] = useState('5');
  const [newStock, setNewStock] = useState('25');
  const [newBarcode, setNewBarcode] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Upload Invoice state
  const [parsedRows, setParsedRows] = useState<ImportedInvoiceRow[]>([
    { name: 'Organic Basmati 5kg', category: 'Grocery', price: 520, gst: 5, stock: 20, barcode: '' },
    { name: 'Cold Pressed Mustard Oil 1L', category: 'Grocery', price: 215, gst: 5, stock: 30, barcode: '' },
  ]);
  const [importStatus, setImportStatus] = useState<string | null>(null);

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(products.map((p) => p.category)))],
    [products],
  );

  const query = (search || globalSearch).trim().toLowerCase();
  const filtered = useMemo(() => {
    return products.filter((p) => {
      if (filterCat !== 'All' && p.category !== filterCat) return false;
      if (lowStockOnly && p.stock > settings.lowStockAlert) return false;
      if (!query) return true;
      return (
        p.name.toLowerCase().includes(query) ||
        p.category.toLowerCase().includes(query) ||
        p.barcode.toLowerCase().includes(query) ||
        p.sku.toLowerCase().includes(query)
      );
    });
  }, [products, filterCat, lowStockOnly, query, settings.lowStockAlert]);

  useEffect(() => { setPage(1); }, [filterCat, lowStockOnly, query, pageSize]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedProducts = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, safePage, pageSize]);
  const startItem = filtered.length === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endItem = Math.min(filtered.length, safePage * pageSize);

  useEffect(() => { setSelectedIds(new Set()); }, [filterCat, lowStockOnly, query, pageSize, safePage, filtered.length]);

  const allSelected = pagedProducts.length > 0 && pagedProducts.every((p) => selectedIds.has(p.id));
  const toggleAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (pagedProducts.every((p) => next.has(p.id))) pagedProducts.forEach((p) => next.delete(p.id));
      else pagedProducts.forEach((p) => next.add(p.id));
      return next;
    });
  };
  const toggleOne = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    if (!window.confirm(`Delete ${selectedIds.size} selected product(s) from inventory? This cannot be undone.`)) return;
    await onBulkDeleteProducts(Array.from(selectedIds));
    setSelectedIds(new Set());
  };

  const [labelItems, setLabelItems] = useState<LabelItemState[] | null>(null);
  const [labelConfig, setLabelConfig] = useState<LabelPrintConfig>(() =>
    buildDefaultLabelConfig(settings),
  );
  const [printerMessage, setPrinterMessage] = useState<string | null>(null);
  const [serialBaud, setSerialBaud] = useState(9600);
  const printer = useP58DPrinter();

  useEffect(() => {
    setLabelConfig({
      ...buildDefaultLabelConfig(settings),
      mode: 'thermal',
    });
  }, [
    settings.barcodeLabelHeightMm,
    settings.barcodeLabelGapMm,
    settings.printerDensity,
  ]);

  // Optional product attributes
  const [newSize, setNewSize] = useState('');
  const [newColor, setNewColor] = useState('');

  const resetProductForm = () => {
    setNewName('');
    setNewPrice('');
    setNewBarcode('');
    setNewStock('25');
    setNewCategory('General');
    setNewGst('5');
    setNewSize('');
    setNewColor('');
    setEditingProduct(null);
    setFormError(null);
  };

  const openAddModal = () => {
    resetProductForm();
    setAddOpen(true);
  };

  const openEditModal = (p: Product) => {
    setFormError(null);
    setEditingProduct(p);
    setNewName(p.name);
    setNewCategory(p.category);
    setNewPrice(String(p.price));
    setNewGst(String(p.gst));
    setNewStock(String(p.stock));
    setNewBarcode(p.barcode);
    setNewSize(p.size ?? '');
    setNewColor(p.color ?? '');
    setAddOpen(true);
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || Number(newPrice) <= 0) return;
    setSaving(true);
    setFormError(null);
    try {
      const payload = {
        name: newName.trim(),
        category: newCategory.trim() || 'General',
        price: Number(newPrice),
        gst: Number(newGst) || 0,
        stock: Math.max(0, Number(newStock) || 0),
        barcode: newBarcode.trim() || (editingProduct?.barcode ?? ''),
        size: newSize.trim(),
        color: newColor.trim(),
      };
      if (editingProduct) {
        await onUpdateProduct(editingProduct.id, payload);
      } else {
        await onCreateProduct(payload);
      }
      setAddOpen(false);
      resetProductForm();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save product.');
    } finally {
      setSaving(false);
    }
  };

  const handleFileParse = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const items: ImportedInvoiceRow[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
      if (i === 0 && cols[0]?.toLowerCase().includes('name')) continue;
      const name = cols[0];
      if (!name) continue;
      items.push({
        name,
        category: cols[1] || 'Imported',
        price: Math.max(1, Number(cols[2]) || 100),
        gst: Number.isFinite(Number(cols[3])) ? Number(cols[3]) : 5,
        stock: Math.max(1, Math.floor(Number(cols[4]) || 10)),
        barcode: cols[5] || '',
      });
    }
    if (items.length > 0) {
      setParsedRows(items);
      setImportStatus(`Parsed ${items.length} rows from ${file.name}`);
    } else {
      setImportStatus('No valid CSV rows detected. Expected: Name,Category,Price,GST,Stock,Barcode');
    }
  };

  const downloadSampleCsv = () => {
    const csv = [
      'Name,Category,Price,GST,Stock,Barcode',
      'Premium Basmati Rice 5kg,Grocery,510,5,25,8901030992001',
      'Pure Cow Ghee 500ml,Dairy,365,12,18,8901030992002',
      'Filter Coffee Powder 250g,Beverages,195,5,30,8901030992003',
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'shopiq-purchase-sample.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleConfirmImport = async () => {
    if (parsedRows.length === 0) return;
    setSaving(true);
    try {
      const res = await onImportProducts(parsedRows);
      setImportStatus(
        `Imported into PostgreSQL: ${res.createdCount} added, ${res.updatedCount} restocked.`,
      );
      setTimeout(() => {
        onSetUploadModalOpen(false);
        setImportStatus(null);
      }, 900);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProduct = (product: Product) => {
    if (!window.confirm(`Delete "${product.name}" from inventory? This cannot be undone.`)) return;
    void onDeleteProduct(product.id);
  };

  const openBarcodeLabel = (product: Product) => {
    setPrinterMessage(null);
    setLabelItems([{ product, qty: 1 }]);
  };

  const openSelectedBarcodeLabels = () => {
    const items = products
      .filter((p) => selectedIds.has(p.id))
      .map((p) => ({ product: p, qty: 1 }));
    if (items.length > 0) {
      setPrinterMessage(null);
      setLabelItems(items);
    }
  };

  const updateLabelQty = (productId: number, qty: number) => {
    setLabelItems((prev) =>
      prev
        ? prev.map((item) =>
            item.product.id === productId
              ? { ...item, qty: Math.min(100, Math.max(1, Math.floor(qty) || 1)) }
              : item,
          )
        : prev,
    );
  };

  const removeLabelItem = (productId: number) => {
    setLabelItems((prev) => {
      if (!prev) return prev;
      const next = prev.filter((item) => item.product.id !== productId);
      return next.length > 0 ? next : null;
    });
  };

  const expandLabelCopies = (): Product[] => {
    if (!labelItems) return [];
    const copies: Product[] = [];
    for (const item of labelItems) {
      const qty = Math.min(100, Math.max(1, Math.floor(item.qty) || 1));
      for (let i = 0; i < qty; i += 1) {
        copies.push(item.product);
        if (copies.length >= 400) return copies;
      }
    }
    return copies;
  };

  const printBarcodeLabels = () => {
    const copies = expandLabelCopies();
    if (copies.length === 0) return;
    printHtmlDocument(buildLabelSheetHtml(copies, labelConfig));
  };

  const openPrintPage = () => {
    const copies = expandLabelCopies();
    if (copies.length === 0) return;
    openLabelPrintPage(buildLabelSheetHtml(copies, labelConfig, { toolbar: true }));
  };

  const printDirectEscPos = async () => {
    const copies = expandLabelCopies();
    if (copies.length === 0) return;
    setPrinterMessage(null);
    try {
      const bytes = await printer.printCopies(copies, labelConfig);
      setPrinterMessage(
        `Transmitted ${bytes} bytes for ${copies.length} label${
          copies.length === 1 ? '' : 's'
        }. This confirms Bluetooth write only — verify the printed label.`,
      );
    } catch (err) {
      setPrinterMessage(
        err instanceof Error ? err.message : 'Direct printing failed before data was sent.',
      );
    }
  };

  const printTestLabel = async () => {
    setPrinterMessage(null);
    try {
      const bytes = await printer.printTest(labelConfig);
      setPrinterMessage(
        `Test label transmitted (${bytes} bytes). Check the P58D output: ShopiQ / TEST PRINT / TEST12345 / Price ₹100.`,
      );
    } catch (err) {
      setPrinterMessage(
        err instanceof Error ? err.message : 'Test print failed before data was sent.',
      );
    }
  };

  const connectPrinter = async (type: 'usb' | 'serial' | 'bluetooth') => {
    setPrinterMessage(null);
    const ok = await printer.connect(type, { baudRate: serialBaud });
    if (ok) {
      setPrinterMessage(`P58D connected via ${type.toUpperCase()}. You can now print labels directly.`);
    }
  };

  const updateLabelConfig = (patch: Partial<LabelPrintConfig>) => {
    setLabelConfig((prev) => ({ ...prev, ...patch }));
  };

  const totalLabels = labelItems
    ? labelItems.reduce((sum, item) => sum + Math.min(100, Math.max(1, Math.floor(item.qty) || 1)), 0)
    : 0;

  const totalValue = products.reduce((sum, p) => sum + p.price * p.stock, 0);
  const lowCount = products.filter((p) => p.stock <= settings.lowStockAlert).length;

  return (
    <div className="space-y-5 pop">
      <div className="glass card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">Inventory Management</h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {domainLabel} • {products.length} SKUs • Valuation {formatINR(totalValue)} •{' '}
            <span className="text-rose-600 font-bold">{lowCount} low stock</span>
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={() => onSetUploadModalOpen(true)}
            className="px-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-xs font-extrabold text-slate-800 hover:bg-slate-50 flex items-center gap-2"
          >
            <Upload className="w-4 h-4 text-purple-600" />
            Upload Invoice
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="grad2 text-white px-4 py-2.5 rounded-2xl text-xs font-extrabold shadow-md shadow-indigo-500/20 flex items-center gap-2"
          >
            <PackagePlus className="w-4 h-4" />
            Add Product
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="glass card p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setFilterCat(cat)}
              className={`chip ${filterCat === cat ? 'active' : ''}`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setLowStockOnly((v) => !v)}
            className={`chip flex items-center gap-1.5 ${lowStockOnly ? 'active' : ''}`}
          >
            <AlertCircle className="w-3.5 h-3.5" /> Low Stock
          </button>
          <div className="relative flex-1 sm:w-56">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                const code = search.trim().toLowerCase();
                if (!code) return;
                const match = products.find(
                  (p) =>
                    p.barcode.trim().toLowerCase() === code ||
                    p.sku.trim().toLowerCase() === code,
                );
                if (match) {
                  setSearch(match.barcode);
                  openBarcodeLabel(match);
                }
              }}
              placeholder="Search or scan SKU / barcode..."
              className="w-full pl-9 pr-3 py-2 rounded-2xl border border-slate-200 bg-white text-xs font-medium"
            />
          </div>
        </div>
      </div>

      {/* Product Table */}
      <div className="glass card p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
          <div className="text-xs font-bold text-slate-500">
            Showing <span className="text-slate-900">{startItem}-{endItem}</span> of <span className="text-slate-900">{filtered.length}</span> products
          </div>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
              <input type="checkbox" checked={allSelected} onChange={toggleAll} disabled={pagedProducts.length === 0} className="w-4 h-4 rounded border-slate-300 accent-indigo-600" />
              Select all
            </label>
            {selectedIds.size > 0 && (
              <>
                <button
                  type="button"
                  onClick={openSelectedBarcodeLabels}
                  className="px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-700 text-xs font-extrabold hover:bg-indigo-100 flex items-center gap-1"
                >
                  <Barcode className="w-3.5 h-3.5" /> Print Barcodes ({selectedIds.size})
                </button>
                <button
                  type="button"
                  onClick={handleBulkDelete}
                  className="px-3 py-1.5 rounded-xl bg-rose-50 text-rose-700 text-xs font-extrabold hover:bg-rose-100 flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete ({selectedIds.size})
                </button>
              </>
            )}
            <label className="text-xs font-semibold text-slate-500">Rows</label>
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold"
            >
              <option value={10}>10</option>
              <option value={20}>20</option>
              <option value={50}>50</option>
            </select>
          </div>
        </div>
        <div className="table-wrap">
          <table className="shopiq-table">
            <thead>
              <tr>
                <th className="w-10">
                  <input type="checkbox" checked={allSelected} onChange={toggleAll} disabled={pagedProducts.length === 0} className="w-4 h-4 rounded border-slate-300 accent-indigo-600" aria-label="Select all products" />
                </th>
                <th>Product</th>
                <th>Category</th>
                <th>Barcode</th>
                <th>Rate</th>
                <th>GST</th>
                <th>Stock</th>
                <th>Sold</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {pagedProducts.length === 0 && (
                <tr>
                  <td colSpan={9} className="text-center py-10 text-sm text-slate-500">No products found.</td>
                </tr>
              )}
              {pagedProducts.map((p) => {
                const isLow = p.stock <= settings.lowStockAlert;
                return (
                  <tr key={p.id}>
                    <td>
                      <input type="checkbox" checked={selectedIds.has(p.id)} onChange={() => toggleOne(p.id)} className="w-4 h-4 rounded border-slate-300 accent-indigo-600" aria-label={`Select ${p.name}`} />
                    </td>
                    <td>
                      <div className="font-bold text-slate-900">{p.name}</div>
                      <div className="text-[11px] font-mono text-slate-400">{p.sku}</div>
                    </td>
                    <td>
                      <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-semibold">
                        {p.category}
                      </span>
                    </td>
                    <td>
                      <div className="w-[132px]">
                        <BarcodeSvg value={p.barcode} barHeight={36} />
                        <div className="mt-1 font-mono text-[10px] tracking-wide text-slate-500 text-center break-all">
                          {p.barcode}
                        </div>
                      </div>
                    </td>
                    <td className="font-extrabold tabular-nums">{formatINR(p.price)}</td>
                    <td className="tabular-nums text-xs font-bold">{p.gst}%</td>
                    <td>
                      <span
                        className={`px-2.5 py-1 rounded-full text-xs font-extrabold tabular-nums ${
                          isLow ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {p.stock}
                      </span>
                    </td>
                    <td className="tabular-nums text-slate-600">{p.sold}</td>
                    <td>
                      <div className="flex items-center gap-1.5 flex-wrap min-w-[220px]">
                        <button
                          type="button"
                          onClick={() => onAdjustStock(p.id, 10)}
                          className="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-bold hover:bg-emerald-100 flex items-center gap-0.5"
                          title="Stock In +10"
                        >
                          <Plus className="w-3 h-3" /> 10
                        </button>
                        <button
                          type="button"
                          onClick={() => onAdjustStock(p.id, -1)}
                          className="px-2 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-bold hover:bg-slate-200 flex items-center"
                          title="Stock Out -1"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(p)}
                          className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-bold hover:bg-indigo-100 flex items-center gap-1"
                          title="Edit product"
                        >
                          <Edit3 className="w-3 h-3" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => openBarcodeLabel(p)}
                          className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-bold hover:bg-slate-200 flex items-center gap-1"
                          title="Print barcode label"
                        >
                          <Barcode className="w-3 h-3" /> Barcode
                        </button>
                        <button
                          type="button"
                          disabled={p.stock <= 0}
                          onClick={() => onBillProduct(p)}
                          className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 text-xs font-bold hover:bg-amber-100 disabled:opacity-40 flex items-center gap-1"
                        >
                          <Receipt className="w-3 h-3" /> Bill
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteProduct(p)}
                          className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 text-xs font-bold hover:bg-rose-100 flex items-center gap-1"
                          title="Delete product"
                        >
                          <Trash2 className="w-3 h-3" /> Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mt-4 pt-3 border-t border-slate-100">
          <div className="text-xs text-slate-500">Page <span className="font-bold text-slate-800">{safePage}</span> of <span className="font-bold text-slate-800">{totalPages}</span></div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={safePage <= 1}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 disabled:opacity-40 flex items-center gap-1"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={safePage >= totalPages}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 disabled:opacity-40 flex items-center gap-1"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Add/Edit Product Modal */}
      {addOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl pop">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-extrabold text-lg text-slate-900">{editingProduct ? 'Edit Product' : 'Add New Product'}</h3>
              <button
                type="button"
                onClick={() => { setAddOpen(false); resetProductForm(); }}
                className="p-2 rounded-xl bg-slate-100 text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddSubmit} className="space-y-3.5">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
                  {formError}
                </div>
              )}
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Product Name</label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g., Filter Coffee 500g"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">Category</label>
                  <input
                    type="text"
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">Price (₹)</label>
                  <input
                    type="number"
                    required
                    min={1}
                    value={newPrice}
                    onChange={(e) => setNewPrice(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">GST (%)</label>
                  <select
                    value={newGst}
                    onChange={(e) => setNewGst(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm"
                  >
                    <option value="0">0%</option>
                    <option value="5">5%</option>
                    <option value="12">12%</option>
                    <option value="18">18%</option>
                    <option value="28">28%</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">Initial Stock</label>
                  <input
                    type="number"
                    min={0}
                    value={newStock}
                    onChange={(e) => setNewStock(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">
                    Size <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={newSize}
                    onChange={(e) => setNewSize(e.target.value)}
                    placeholder="e.g., 500g / L / 42"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">
                    Color <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={newColor}
                    onChange={(e) => setNewColor(e.target.value)}
                    placeholder="e.g., Blue"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">
                  Barcode (optional auto-generated)
                </label>
                <input
                  type="text"
                  value={newBarcode}
                  onChange={(e) => setNewBarcode(e.target.value)}
                  placeholder="Leave blank for universal Code 128 barcode (T-2600 / T-6900)"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-mono"
                />
                <p className="mt-1 text-[11px] text-slate-400">
                  Auto-generated as a compact numeric Code 128 barcode for T-2600 and T-6900 scanners. Existing barcodes are preserved on edit.
                </p>
                {newBarcode.trim() && (
                  <div className="mt-2 p-2.5 rounded-xl bg-white border border-slate-200">
                    <BarcodeSvg value={newBarcode.trim()} barHeight={44} />
                    <div className="mt-1 text-center font-mono text-[10px] text-slate-600 break-all">
                      {newBarcode.trim()}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={saving}
                className="w-full grad2 text-white font-extrabold py-3 rounded-2xl text-sm"
              >
                {saving ? 'Saving to PostgreSQL...' : editingProduct ? 'Update Product' : 'Save Product'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Barcode Product Details / Label Print Modal */}
      {labelItems && labelItems.length > 0 && (() => {
        const primary = labelItems[0].product;
        const previewCopies: Product[] = [];
        for (const item of labelItems) {
          for (let i = 0; i < Math.min(item.qty, 12); i += 1) {
            previewCopies.push(item.product);
            if (previewCopies.length >= 24) break;
          }
          if (previewCopies.length >= 24) break;
        }
        const usableMm = Math.max(
          8,
          labelConfig.labelHeightMm - labelConfig.topMarginMm - labelConfig.bottomMarginMm,
        );
        const sideMarginMm = Math.max(
          0,
          (P58D_PRINTER.paperWidthMm - labelConfig.printableWidthMm) / 2,
        );
        const previewNamePt = Math.min(9.5, Math.max(6, usableMm * 0.19 * 2.0));
        const previewMetaPt = Math.min(7, Math.max(5, usableMm * 0.09 * 2.0));
        const previewCodePt = Math.min(8, Math.max(5.5, usableMm * 0.12 * 2.0));
        const previewFooterPt = Math.min(7.5, Math.max(5, usableMm * 0.11 * 2.0));
        const previewBarHeightMm = Math.max(
          5,
          usableMm - previewNamePt * 0.5 - previewCodePt * 0.5 - previewFooterPt * 0.5 - 1.2,
        );
        const connected = printer.status === 'connected';

        return (
          <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl max-w-5xl w-full max-h-[92vh] overflow-y-auto p-6 shadow-2xl pop space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-extrabold text-lg text-slate-900">
                    P58D Barcode Label Printing
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Code 128 (1D) • 58mm paper • 48mm printable • 203 DPI • T-2600 (2D + 1D) &amp; T-6900 (1D laser) scannable
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setLabelItems(null)}
                  className="p-2 rounded-xl bg-slate-100 text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Selected Products / Details */}
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {labelItems.map((item) => {
                  const p = item.product;
                  const valid = isCode128Valid(p.barcode);
                  const geo = getLabelBarcodeGeometry(p.barcode, labelConfig, 10);
                  return (
                    <div
                      key={p.id}
                      className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-2xl bg-slate-50 border border-slate-200"
                    >
                      <div className="min-w-0">
                        <div className="font-extrabold text-sm text-slate-900 truncate">{p.name}</div>
                        <div className="text-[11px] text-slate-500">
                          SKU <span className="font-mono font-bold">{p.sku}</span> •{' '}
                          <span className={`font-mono font-bold ${valid ? 'text-slate-700' : 'text-rose-600'}`}>
                            {p.barcode || 'NO BARCODE'}
                          </span>{' '}
                          • {formatINR(p.price)} • Stock {p.stock}
                          {(p.size || p.color)
                            ? ` • ${[p.size ? `Size ${p.size}` : '', p.color ? `Color ${p.color}` : ''].filter(Boolean).join(' / ')}`
                            : ''}
                        </div>
                        {!geo.fits && (
                          <div className="mt-1 text-[11px] font-bold text-rose-600">
                            Barcode is too long to fit 48mm at 203 DPI with a scannable module width. Use a shorter barcode.
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <label className="text-[11px] font-bold text-slate-500">Qty</label>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={item.qty}
                          onChange={(e) => updateLabelQty(p.id, Number(e.target.value))}
                          className="w-16 px-2 py-1 rounded-lg border border-slate-200 text-xs font-bold text-center"
                        />
                        <button
                          type="button"
                          onClick={() => downloadBarcodeSvg(p.barcode, `${p.sku || 'product'}-barcode.svg`)}
                          disabled={!valid}
                          className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                          title="Download SVG"
                        >
                          SVG
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadBarcodePng(p.barcode, `${p.sku || 'product'}-barcode.png`)}
                          disabled={!valid}
                          className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                          title="Download PNG"
                        >
                          PNG
                        </button>
                        {labelItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeLabelItem(p.id)}
                            className="p-1.5 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100"
                            title="Remove from print list"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* P58D direct ESC/POS printing */}
              <div className="p-3.5 rounded-2xl bg-slate-900 text-white space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Printer className="w-4 h-4" />
                    <span className="text-xs font-extrabold uppercase tracking-wider">
                      P58D Direct Printing (ESC/POS)
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                        connected
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : printer.status === 'connecting'
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-slate-700 text-slate-300'
                      }`}
                    >
                      {connected
                        ? `CONNECTED • ${printer.connectionType?.toUpperCase()}`
                        : printer.status === 'connecting'
                          ? 'CONNECTING…'
                          : 'NOT CONNECTED'}
                    </span>
                  </div>
                  {connected && (
                    <button
                      type="button"
                      onClick={() => {
                        setPrinterMessage(null);
                        void printer.disconnect();
                      }}
                      disabled={printer.busy}
                      className="px-2.5 py-1.5 rounded-xl bg-white/10 text-[11px] font-bold text-white hover:bg-white/20 flex items-center gap-1.5 disabled:opacity-40"
                    >
                      <Unplug className="w-3.5 h-3.5" /> Disconnect
                    </button>
                  )}
                </div>

                {connected && printer.deviceLabel && (
                  <div className="text-[11px] text-emerald-300 font-mono flex flex-wrap items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" /> {printer.deviceLabel}
                    {printer.connectionInfo && (
                      <span className="text-slate-400">• {printer.connectionInfo}</span>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void connectPrinter('usb')}
                    disabled={!printer.supported.usb || printer.busy}
                    title={printer.supported.usb ? 'Connect P58D over USB (WebUSB)' : 'WebUSB not supported in this browser'}
                    className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-[11px] font-bold flex items-center gap-1.5 disabled:opacity-35 disabled:cursor-not-allowed"
                  >
                    <Usb className="w-3.5 h-3.5" /> Connect USB
                  </button>
                  <button
                    type="button"
                    onClick={() => void connectPrinter('serial')}
                    disabled={!printer.supported.serial || printer.busy}
                    title={printer.supported.serial ? 'Connect P58D over USB Serial (Web Serial)' : 'Web Serial not supported in this browser'}
                    className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-[11px] font-bold flex items-center gap-1.5 disabled:opacity-35 disabled:cursor-not-allowed"
                  >
                    <Cable className="w-3.5 h-3.5" /> Connect Serial
                  </button>
                  <select
                    value={serialBaud}
                    onChange={(e) => setSerialBaud(Number(e.target.value))}
                    className="px-2 py-2 rounded-xl bg-white/10 text-[11px] font-bold text-white border border-white/10"
                    title="Serial baud rate"
                  >
                    <option className="text-slate-900" value={9600}>9600 baud</option>
                    <option className="text-slate-900" value={19200}>19200 baud</option>
                    <option className="text-slate-900" value={38400}>38400 baud</option>
                    <option className="text-slate-900" value="57600">57600 baud</option>
                    <option className="text-slate-900" value={115200}>115200 baud</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void connectPrinter('bluetooth')}
                    disabled={!printer.supported.bluetooth || printer.busy}
                    title={printer.supported.bluetooth ? 'Connect P58D over Bluetooth LE (Web Bluetooth)' : 'Web Bluetooth not supported in this browser'}
                    className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-[11px] font-bold flex items-center gap-1.5 disabled:opacity-35 disabled:cursor-not-allowed"
                  >
                    <Bluetooth className="w-3.5 h-3.5" /> Connect Bluetooth
                  </button>
                  <button
                    type="button"
                    onClick={() => void printDirectEscPos()}
                    disabled={!connected || printer.busy || totalLabels === 0}
                    className="px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[11px] font-extrabold flex items-center gap-1.5 disabled:opacity-35 disabled:cursor-not-allowed"
                  >
                    <Printer className="w-3.5 h-3.5" /> Print Direct ({totalLabels})
                  </button>
                  <button
                    type="button"
                    onClick={() => void printTestLabel()}
                    disabled={!connected || printer.busy}
                    className="px-3 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-[11px] font-extrabold flex items-center gap-1.5 disabled:opacity-35 disabled:cursor-not-allowed"
                    title="Send a simple test label: ShopiQ / TEST PRINT / TEST12345 / Price ₹100"
                  >
                    <Printer className="w-3.5 h-3.5" /> Test Print
                  </button>
                </div>

                {/* Print transmission status (not a print-completion confirmation) */}
                <div className="rounded-xl bg-white/5 border border-white/10 px-3 py-2 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-slate-200">
                      Print status:{' '}
                      <span
                        className={
                          printer.printStatus === 'transmitted'
                            ? 'text-emerald-300'
                            : printer.printStatus === 'error'
                              ? 'text-rose-300'
                              : printer.printStatus === 'sending'
                                ? 'text-amber-300'
                                : 'text-slate-400'
                        }
                      >
                        {printer.printStatus === 'sending'
                          ? `Sending… ${printer.printProgress}%`
                          : printer.printStatus === 'transmitted'
                            ? 'Data transmitted to printer'
                            : printer.printStatus === 'error'
                              ? 'Failed before completion'
                              : 'Idle'}
                      </span>
                    </span>
                    {printer.lastPrintBytes > 0 && (
                      <span className="text-slate-400 font-mono">
                        {printer.lastPrintBytes} bytes
                        {printer.lastPrintAt
                          ? ` • ${new Date(printer.lastPrintAt).toLocaleTimeString()}`
                          : ''}
                      </span>
                    )}
                  </div>
                  {(printer.printStatus === 'sending' || printer.printStatus === 'transmitted') && (
                    <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          printer.printStatus === 'transmitted' ? 'bg-emerald-400' : 'bg-amber-400'
                        }`}
                        style={{ width: `${printer.printProgress}%` }}
                      />
                    </div>
                  )}
                  <div className="text-[10px] text-slate-400">
                    Bluetooth write success only means the data reached the printer buffer; check
                    the paper output to confirm the label printed.
                  </div>
                </div>

                <div className="text-[11px] text-slate-300">
                  Direct printing uses WebUSB / Web Serial / Web Bluetooth where the browser supports it
                  (Chrome or Edge; Bluetooth requires HTTPS or localhost). ESC/POS stream:
                  ESC @ → GS v 0 raster → ESC J feed, sent in paced 20-byte BLE chunks. If unavailable,
                  use the browser print fallback below — it works everywhere.
                </div>
                {(printer.error || printerMessage) && (
                  <div
                    className={`text-[11px] font-bold rounded-xl px-3 py-2 ${
                      printer.error
                        ? 'bg-rose-500/15 text-rose-200'
                        : 'bg-emerald-500/15 text-emerald-200'
                    }`}
                  >
                    {printer.error || printerMessage}
                  </div>
                )}
              </div>

              {/* Label & print settings */}
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end p-3 rounded-2xl bg-indigo-50/60 border border-indigo-100">
                <div className="col-span-2 sm:col-span-2">
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Printer Preset</label>
                  <select
                    value={labelConfig.mode}
                    onChange={(e) =>
                      updateLabelConfig({ mode: e.target.value as 'thermal' | 'a4' })
                    }
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold"
                  >
                    <option value="thermal">P58D Thermal Roll (58mm)</option>
                    <option value="a4">A4 Label Sheet (58mm labels)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Label Height</label>
                  <input
                    type="number"
                    min={15}
                    max={100}
                    value={labelConfig.labelHeightMm}
                    onChange={(e) =>
                      updateLabelConfig({
                        labelHeightMm: clampNumber(e.target.value, 15, 100, 30),
                      })
                    }
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Gap (mm)</label>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    step="0.5"
                    value={labelConfig.gapMm}
                    onChange={(e) =>
                      updateLabelConfig({
                        gapMm: clampNumber(e.target.value, 0, 10, 2),
                      })
                    }
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">Density (0–15)</label>
                  <input
                    type="number"
                    min={0}
                    max={15}
                    value={labelConfig.density}
                    onChange={(e) =>
                      updateLabelConfig({
                        density: Math.floor(clampNumber(e.target.value, 0, 15, 8)),
                      })
                    }
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold"
                  />
                </div>
                <div className="text-xs font-bold text-slate-600 pb-2">
                  Total labels: <span className="text-indigo-700">{totalLabels}</span>
                  <div className="text-[10px] font-semibold text-slate-400">
                    58mm / 48mm printable / 203 DPI
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={printBarcodeLabels}
                  className="grad2 text-white px-4 py-2.5 rounded-2xl text-xs font-extrabold flex items-center gap-2"
                >
                  <Printer className="w-4 h-4" /> Print Barcode Labels
                </button>
                <button
                  type="button"
                  onClick={openPrintPage}
                  className="px-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-xs font-extrabold text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                >
                  <ExternalLink className="w-4 h-4" /> Open Print Page
                </button>
                <button
                  type="button"
                  disabled={!isCode128Valid(primary.barcode)}
                  onClick={() => downloadBarcodePng(primary.barcode, `${primary.sku || 'product'}-barcode.png`)}
                  className="px-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-xs font-extrabold text-slate-700 hover:bg-slate-50 disabled:opacity-40 flex items-center gap-2"
                >
                  <Download className="w-4 h-4" /> Download PNG
                </button>
                <button
                  type="button"
                  disabled={!isCode128Valid(primary.barcode)}
                  onClick={() => downloadBarcodeSvg(primary.barcode, `${primary.sku || 'product'}-barcode.svg`)}
                  className="px-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-xs font-extrabold text-slate-700 hover:bg-slate-50 disabled:opacity-40 flex items-center gap-2"
                >
                  <Download className="w-4 h-4" /> Download SVG
                </button>
              </div>

              {/* Label Preview */}
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Print Preview • 58mm paper / 48mm printable • {labelConfig.labelHeightMm}mm label • 203 DPI • Code 128 with 10-module quiet zones
                </div>
                <div className="p-3 rounded-2xl bg-slate-100 border border-slate-200 overflow-auto max-h-80">
                  <div className="flex flex-wrap gap-3 items-start">
                    {previewCopies.map((p, idx) => {
                      const geo = getLabelBarcodeGeometry(p.barcode, labelConfig, previewBarHeightMm);
                      const meta = [p.size ? `Size ${p.size}` : '', p.color ? `Color ${p.color}` : ''].filter(Boolean).join(' • ');
                      return (
                        <div
                          key={`${p.id}-${idx}`}
                          style={{
                            width: `${P58D_PRINTER.paperWidthMm}mm`,
                            height: `${labelConfig.labelHeightMm}mm`,
                            paddingTop: `${labelConfig.topMarginMm}mm`,
                            paddingBottom: `${labelConfig.bottomMarginMm}mm`,
                            paddingLeft: `${sideMarginMm}mm`,
                            paddingRight: `${sideMarginMm}mm`,
                          }}
                          className="shrink-0 bg-white border border-dashed border-slate-300 flex flex-col items-center text-center text-black overflow-hidden"
                        >
                          <div
                            className="w-full font-bold leading-tight overflow-hidden"
                            style={{ fontSize: `${previewNamePt}pt` }}
                          >
                            {p.name}
                          </div>
                          {meta && (
                            <div
                              className="w-full font-semibold leading-tight truncate"
                              style={{ fontSize: `${previewMetaPt}pt` }}
                            >
                              {meta}
                            </div>
                          )}
                          <div className="w-full flex items-center justify-center overflow-hidden" style={{ height: `${previewBarHeightMm}mm` }}>
                            {geo.valid ? (
                              <div
                                className="barcode-svg"
                                style={{ width: `${geo.widthMm}mm`, maxWidth: '100%' }}
                                dangerouslySetInnerHTML={{ __html: geo.svg }}
                              />
                            ) : (
                              <span className="text-[7px] text-rose-600 font-bold">INVALID / TOO WIDE BARCODE</span>
                            )}
                          </div>
                          <div
                            className="w-full font-mono font-bold leading-tight truncate"
                            style={{ fontSize: `${previewCodePt}pt` }}
                          >
                            {p.barcode}
                          </div>
                          <div
                            className="w-full flex items-center justify-between gap-1 font-bold leading-tight"
                            style={{ fontSize: `${previewFooterPt}pt` }}
                          >
                            <span className="font-mono truncate">SKU {p.sku}</span>
                            <span className="shrink-0">{formatINR(p.price)}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Upload Purchase Invoice Modal */}
      {uploadModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl pop space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-purple-700" />
                <h3 className="font-extrabold text-lg text-slate-900">
                  Import Supplier Purchase Invoice
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onSetUploadModalOpen(false)}
                className="p-2 rounded-xl bg-slate-100 text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 border border-dashed border-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-slate-800">
                  Upload CSV / TXT supplier bill
                </div>
                <div className="text-xs text-slate-500">
                  Columns: Name, Category, Price, GST %, Stock, Barcode
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={downloadSampleCsv}
                  className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" /> Sample CSV
                </button>
                <label className="grad2 text-white px-3.5 py-2 rounded-xl text-xs font-extrabold cursor-pointer">
                  Choose File
                  <input
                    type="file"
                    accept=".csv,.txt"
                    onChange={handleFileParse}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {importStatus && (
              <div className="px-4 py-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-xs font-bold text-indigo-800">
                {importStatus}
              </div>
            )}

            <div className="table-wrap border border-slate-200 rounded-2xl">
              <table className="shopiq-table">
                <thead>
                  <tr>
                    <th>Item Name</th>
                    <th>Category</th>
                    <th>Price (₹)</th>
                    <th>GST %</th>
                    <th>Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {parsedRows.map((row, idx) => (
                    <tr key={idx}>
                      <td>
                        <input
                          type="text"
                          value={row.name}
                          onChange={(e) => {
                            const next = [...parsedRows];
                            next[idx] = { ...row, name: e.target.value };
                            setParsedRows(next);
                          }}
                          className="w-full px-2 py-1 rounded-lg border border-slate-200 text-xs font-bold"
                        />
                      </td>
                      <td>
                        <input
                          type="text"
                          value={row.category}
                          onChange={(e) => {
                            const next = [...parsedRows];
                            next[idx] = { ...row, category: e.target.value };
                            setParsedRows(next);
                          }}
                          className="w-28 px-2 py-1 rounded-lg border border-slate-200 text-xs"
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          value={row.price}
                          onChange={(e) => {
                            const next = [...parsedRows];
                            next[idx] = { ...row, price: Number(e.target.value) || 0 };
                            setParsedRows(next);
                          }}
                          className="w-20 px-2 py-1 rounded-lg border border-slate-200 text-xs tabular-nums"
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          value={row.gst}
                          onChange={(e) => {
                            const next = [...parsedRows];
                            next[idx] = { ...row, gst: Number(e.target.value) || 0 };
                            setParsedRows(next);
                          }}
                          className="w-16 px-2 py-1 rounded-lg border border-slate-200 text-xs tabular-nums"
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          value={row.stock}
                          onChange={(e) => {
                            const next = [...parsedRows];
                            next[idx] = { ...row, stock: Number(e.target.value) || 0 };
                            setParsedRows(next);
                          }}
                          className="w-16 px-2 py-1 rounded-lg border border-slate-200 text-xs tabular-nums"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() =>
                  setParsedRows((r) => [
                    ...r,
                    { name: '', category: 'General', price: 100, gst: 5, stock: 10, barcode: '' },
                  ])
                }
                className="px-4 py-2.5 rounded-2xl border border-slate-200 text-xs font-bold text-slate-700"
              >
                + Add Row
              </button>
              <button
                type="button"
                disabled={saving || parsedRows.length === 0}
                onClick={handleConfirmImport}
                className="grad2 text-white px-5 py-2.5 rounded-2xl text-xs font-extrabold"
              >
                {saving ? 'Importing...' : `Import ${parsedRows.length} Items to Inventory`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
