import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Reorder } from 'framer-motion';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  Clock,
  Copy,
  Edit3,
  GripVertical,
  ImagePlus,
  Layers,
  PauseCircle,
  PlayCircle,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { uploadStoreMenuImage } from '../../lib/imageUpload';
import { formatCurrencyBRL, sanitizeText } from '../../lib/validators';
import {
  Category,
  Product,
  ProductAddonGroup,
  ProductVariation,
  Store,
  VALIDATION_LIMITS,
} from '../../types/domain';

interface MenuManagerProps {
  store: Store;
}

function makeLocalId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function MenuManager({ store }: MenuManagerProps) {
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategoryId, setFilterCategoryId] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'paused' | 'out_of_stock'>('all');

  // Category modal / drawer state
  const [catFormOpen, setCatFormOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [catName, setCatName] = useState('');
  const [catActive, setCatActive] = useState(true);
  const [catScheduleEnabled, setCatScheduleEnabled] = useState(false);
  const [catStartTime, setCatStartTime] = useState('11:00');
  const [catEndTime, setCatEndTime] = useState('15:00');
  const [catError, setCatError] = useState('');
  const [savingCat, setSavingCat] = useState(false);

  // Product modal state
  const [prodFormOpen, setProdFormOpen] = useState(false);
  const [editingProd, setEditingProd] = useState<Product | null>(null);
  const [prodName, setProdName] = useState('');
  const [prodDesc, setProdDesc] = useState('');
  const [prodCategoryId, setProdCategoryId] = useState('');
  const [prodPrice, setProdPrice] = useState('');
  const [prodPromoPrice, setProdPromoPrice] = useState('');
  const [prodPrepTime, setProdPrepTime] = useState('20');
  const [prodAvailable, setProdAvailable] = useState(true);
  const [prodStockEnabled, setProdStockEnabled] = useState(false);
  const [prodStockCount, setProdStockCount] = useState('10');
  const [prodImageUrl, setProdImageUrl] = useState('');
  const [uploadingImg, setUploadingImg] = useState(false);
  const [prodVariations, setProdVariations] = useState<ProductVariation[]>([]);
  const [prodAddonGroups, setProdAddonGroups] = useState<ProductAddonGroup[]>([]);
  const [prodError, setProdError] = useState('');
  const [savingProd, setSavingProd] = useState(false);

  const loadMenu = useCallback(async () => {
    setLoading(true);
    try {
      const [catSnap, prodSnap] = await Promise.all([
        getDocs(queryCategories(store.id)),
        getDocs(queryProducts(store.id)),
      ]);
      const loadedCats = catSnap.docs
        .map((d) => d.data() as Category)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      const loadedProds = prodSnap.docs.map((d) => d.data() as Product);
      setCategories(loadedCats);
      setProducts(loadedProds);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `stores/${store.id}/products`);
    } finally {
      setLoading(false);
    }
  }, [store.id]);

  useEffect(() => {
    loadMenu();
  }, [loadMenu]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (filterCategoryId !== 'all' && p.categoryId !== filterCategoryId) return false;
      if (filterStatus === 'active' && (!p.available || (p.stockEnabled && (p.stockCount ?? 0) <= 0))) {
        return false;
      }
      if (filterStatus === 'paused' && p.available) return false;
      if (filterStatus === 'out_of_stock' && !(p.stockEnabled && (p.stockCount ?? 0) <= 0)) {
        return false;
      }
      if (q) {
        const hay = `${p.name} ${p.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [products, searchQuery, filterCategoryId, filterStatus]);

  // --- CATEGORY HANDLERS ---
  const openCreateCategory = () => {
    setEditingCat(null);
    setCatName('');
    setCatActive(true);
    setCatScheduleEnabled(false);
    setCatStartTime('11:00');
    setCatEndTime('15:00');
    setCatError('');
    setCatFormOpen(true);
  };

  const openEditCategory = (cat: Category) => {
    setEditingCat(cat);
    setCatName(cat.name);
    setCatActive(cat.active);
    setCatScheduleEnabled(Boolean(cat.schedule?.enabled));
    setCatStartTime(cat.schedule?.startTime || '11:00');
    setCatEndTime(cat.schedule?.endTime || '15:00');
    setCatError('');
    setCatFormOpen(true);
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setCatError('');
    const cleanName = sanitizeText(catName, VALIDATION_LIMITS.CATEGORY_NAME_MAX);
    if (cleanName.length < 2) {
      setCatError('O nome da categoria deve ter pelo menos 2 caracteres.');
      return;
    }

    setSavingCat(true);
    try {
      const schedulePayload = catScheduleEnabled
        ? { enabled: true, startTime: catStartTime, endTime: catEndTime }
        : { enabled: false, startTime: catStartTime, endTime: catEndTime };

      if (editingCat) {
        await updateDoc(doc(db, 'stores', store.id, 'categories', editingCat.id), {
          name: cleanName,
          active: catActive,
          schedule: schedulePayload,
          updatedAt: serverTimestamp(),
        });
        setCategories((prev) =>
          prev.map((c) =>
            c.id === editingCat.id
              ? { ...c, name: cleanName, active: catActive, schedule: schedulePayload }
              : c
          )
        );
      } else {
        const catRef = doc(collection(db, 'stores', store.id, 'categories'));
        const nextSort =
          categories.length > 0 ? Math.max(...categories.map((c) => c.sortOrder)) + 1 : 1;
        const newCat: Category = {
          id: catRef.id,
          storeId: store.id,
          name: cleanName,
          sortOrder: nextSort,
          active: catActive,
          schedule: schedulePayload,
        };
        await setDoc(catRef, {
          ...newCat,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setCategories((prev) => [...prev, newCat]);
      }
      setCatFormOpen(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `stores/${store.id}/categories`);
    } finally {
      setSavingCat(false);
    }
  };

  const handleToggleCategoryActive = async (cat: Category) => {
    try {
      await updateDoc(doc(db, 'stores', store.id, 'categories', cat.id), {
        active: !cat.active,
        updatedAt: serverTimestamp(),
      });
      setCategories((prev) =>
        prev.map((c) => (c.id === cat.id ? { ...c, active: !cat.active } : c))
      );
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.UPDATE,
        `stores/${store.id}/categories/${cat.id}`
      );
    }
  };

  const handleDeleteCategory = async (cat: Category) => {
    const linked = products.filter((p) => p.categoryId === cat.id).length;
    if (linked > 0) {
      setCatError(`Remova ou mova os ${linked} produto(s) desta categoria antes de excluí-la.`);
      return;
    }
    try {
      await deleteDoc(doc(db, 'stores', store.id, 'categories', cat.id));
      setCategories((prev) => prev.filter((c) => c.id !== cat.id));
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.DELETE,
        `stores/${store.id}/categories/${cat.id}`
      );
    }
  };

  const persistCategoryOrder = async (reordered: Category[]) => {
    const updated = reordered.map((c, idx) => ({ ...c, sortOrder: idx + 1 }));
    setCategories(updated);
    const batch = writeBatch(db);
    updated.forEach((cat) => {
      batch.update(doc(db, 'stores', store.id, 'categories', cat.id), {
        sortOrder: cat.sortOrder,
        updatedAt: serverTimestamp(),
      });
    });
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `stores/${store.id}/categories`);
    }
  };

  // --- PRODUCT HANDLERS ---
  const openCreateProduct = () => {
    setEditingProd(null);
    setProdName('');
    setProdDesc('');
    setProdCategoryId(categories[0]?.id || '');
    setProdPrice('');
    setProdPromoPrice('');
    setProdPrepTime('20');
    setProdAvailable(true);
    setProdStockEnabled(false);
    setProdStockCount('10');
    setProdImageUrl('');
    setProdVariations([]);
    setProdAddonGroups([]);
    setProdError('');
    setProdFormOpen(true);
  };

  const openEditProduct = (prod: Product) => {
    setEditingProd(prod);
    setProdName(prod.name);
    setProdDesc(prod.description || '');
    setProdCategoryId(prod.categoryId);
    setProdPrice(String(prod.price));
    setProdPromoPrice(prod.promoPrice ? String(prod.promoPrice) : '');
    setProdPrepTime(String(prod.prepTimeMinutes ?? 20));
    setProdAvailable(prod.available);
    setProdStockEnabled(Boolean(prod.stockEnabled));
    setProdStockCount(String(prod.stockCount ?? 0));
    setProdImageUrl(prod.imageUrl || '');
    setProdVariations(prod.variations ? prod.variations.map((v) => ({ ...v })) : []);
    setProdAddonGroups(
      prod.addonGroups
        ? prod.addonGroups.map((g) => ({ ...g, options: g.options.map((o) => ({ ...o })) }))
        : []
    );
    setProdError('');
    setProdFormOpen(true);
  };

  const handleDuplicateProduct = async (prod: Product) => {
    try {
      const prodRef = doc(collection(db, 'stores', store.id, 'products'));
      const copyPayload: Product = {
        ...prod,
        id: prodRef.id,
        name: sanitizeText(`${prod.name} (Cópia)`, VALIDATION_LIMITS.PRODUCT_NAME_MAX),
        available: false,
      };
      await setDoc(prodRef, {
        ...copyPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setProducts((prev) => [copyPayload, ...prev]);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `stores/${store.id}/products`);
    }
  };

  const handleToggleProductAvailable = async (prod: Product) => {
    try {
      await updateDoc(doc(db, 'stores', store.id, 'products', prod.id), {
        available: !prod.available,
        updatedAt: serverTimestamp(),
      });
      setProducts((prev) =>
        prev.map((p) => (p.id === prod.id ? { ...p, available: !prod.available } : p))
      );
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.UPDATE,
        `stores/${store.id}/products/${prod.id}`
      );
    }
  };

  const handleDeleteProduct = async (prodId: string) => {
    try {
      await deleteDoc(doc(db, 'stores', store.id, 'products', prodId));
      setProducts((prev) => prev.filter((p) => p.id !== prodId));
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.DELETE,
        `stores/${store.id}/products/${prodId}`
      );
    }
  };

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProdError('');
    setUploadingImg(true);
    try {
      const url = await uploadStoreMenuImage(file, store.id, 'products');
      setProdImageUrl(url);
    } catch (err) {
      setProdError(err instanceof Error ? err.message : 'Erro ao enviar imagem.');
    } finally {
      setUploadingImg(false);
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setProdError('');

    const cleanName = sanitizeText(prodName, VALIDATION_LIMITS.PRODUCT_NAME_MAX);
    const cleanDesc = sanitizeText(prodDesc, VALIDATION_LIMITS.PRODUCT_DESC_MAX);
    const parsedPrice = Number(prodPrice.replace(',', '.'));
    const parsedPromo = prodPromoPrice.trim() ? Number(prodPromoPrice.replace(',', '.')) : undefined;
    const parsedPrep = Math.max(0, Math.min(300, Math.floor(Number(prodPrepTime) || 0)));
    const parsedStock = Math.max(0, Math.floor(Number(prodStockCount) || 0));

    if (cleanName.length < 2) {
      setProdError('Informe o nome do produto (mínimo 2 caracteres).');
      return;
    }
    if (!prodCategoryId) {
      setProdError('Selecione uma categoria para o produto.');
      return;
    }
    if (Number.isNaN(parsedPrice) || parsedPrice < 0) {
      setProdError('Informe um preço válido maior ou igual a zero.');
      return;
    }
    if (parsedPromo !== undefined) {
      if (Number.isNaN(parsedPromo) || parsedPromo <= 0 || parsedPromo >= parsedPrice) {
        setProdError('O preço promocional deve ser maior que zero e menor que o preço original.');
        return;
      }
    }

    // Validate variations
    for (const v of prodVariations) {
      if (!v.name.trim() || Number.isNaN(Number(v.price)) || Number(v.price) < 0) {
        setProdError('Todas as variações devem ter nome e preço válidos.');
        return;
      }
    }

    // Validate addon groups
    for (const g of prodAddonGroups) {
      if (!g.name.trim()) {
        setProdError('Todos os grupos de complementos devem possuir um nome.');
        return;
      }
      if (g.options.length === 0) {
        setProdError(`O grupo "${g.name}" precisa ter pelo menos 1 opção.`);
        return;
      }
      if (g.min > g.max || g.max < 1) {
        setProdError(`Verifique os limites mínimo/máximo do grupo "${g.name}".`);
        return;
      }
      for (const opt of g.options) {
        if (!opt.name.trim() || Number.isNaN(Number(opt.price)) || Number(opt.price) < 0) {
          setProdError(`Opção inválida no grupo "${g.name}".`);
          return;
        }
      }
    }

    const sanitizedVariations = prodVariations.map((v) => ({
      id: v.id,
      name: sanitizeText(v.name, 60),
      price: Number(v.price),
    }));

    const sanitizedAddons = prodAddonGroups.map((g) => ({
      id: g.id,
      name: sanitizeText(g.name, 60),
      required: Boolean(g.required),
      min: g.required ? Math.max(1, Number(g.min || 1)) : Math.max(0, Number(g.min || 0)),
      max: Math.max(1, Number(g.max || 1)),
      options: g.options.map((o) => ({
        id: o.id,
        name: sanitizeText(o.name, 60),
        price: Number(o.price || 0),
      })),
    }));

    const autoAvailable = prodStockEnabled && parsedStock <= 0 ? false : prodAvailable;

    setSavingProd(true);
    try {
      const targetId = editingProd ? editingProd.id : doc(collection(db, 'stores', store.id, 'products')).id;
      const prodDocRef = doc(db, 'stores', store.id, 'products', targetId);

      const payload: Product = {
        id: targetId,
        storeId: store.id,
        categoryId: prodCategoryId,
        name: cleanName,
        ...(cleanDesc ? { description: cleanDesc } : {}),
        price: parsedPrice,
        ...(parsedPromo !== undefined ? { promoPrice: parsedPromo } : {}),
        prepTimeMinutes: parsedPrep,
        ...(prodImageUrl ? { imageUrl: prodImageUrl.slice(0, VALIDATION_LIMITS.IMAGE_URL_MAX) } : {}),
        available: autoAvailable,
        stockEnabled: prodStockEnabled,
        stockCount: parsedStock,
        variations: sanitizedVariations,
        addonGroups: sanitizedAddons,
      };

      if (editingProd) {
        await setDoc(
          prodDocRef,
          {
            ...payload,
            createdAt: editingProd.createdAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          }
        );
        setProducts((prev) =>
          prev.map((p) => (p.id === targetId ? { ...p, ...payload } : p))
        );
      } else {
        await setDoc(prodDocRef, {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setProducts((prev) => [payload, ...prev]);
      }

      setProdFormOpen(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `stores/${store.id}/products`);
    } finally {
      setSavingProd(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-32 rounded-3xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
        <div className="h-64 rounded-3xl bg-stone-200 dark:bg-stone-800 animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* CATEGORIES SECTION */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold">Categorias do cardápio</h2>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Arraste para reordenar. Você pode pausar ou definir um horário específico de exibição.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateCategory}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-stone-900 dark:bg-stone-100 text-white dark:text-stone-900 text-xs font-semibold"
          >
            <Plus className="w-4 h-4" />
            Nova categoria
          </button>
        </div>

        {catError && !catFormOpen && (
          <p className="text-xs font-semibold text-red-600">{catError}</p>
        )}

        {categories.length === 0 ? (
          <p className="text-sm text-stone-500 py-4">
            Nenhuma categoria cadastrada ainda. Crie a primeira categoria para adicionar produtos.
          </p>
        ) : (
          <Reorder.Group
            axis="y"
            values={categories}
            onReorder={(reordered) => void persistCategoryOrder(reordered)}
            className="space-y-2"
          >
            {categories.map((cat) => (
              <Reorder.Item
                key={cat.id}
                value={cat}
                className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl border border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-800/40 cursor-grab active:cursor-grabbing"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <GripVertical className="w-4 h-4 text-stone-400 shrink-0" />
                  <div className="min-w-0">
                    <p className={`text-sm font-bold truncate ${!cat.active ? 'line-through text-stone-400' : ''}`}>
                      {cat.name}
                    </p>
                    <p className="text-[11px] text-stone-500 dark:text-stone-400">
                      {products.filter((p) => p.categoryId === cat.id).length} itens
                      {cat.schedule?.enabled
                        ? ` · Horário ${cat.schedule.startTime}–${cat.schedule.endTime}`
                        : ''}
                      {!cat.active ? ' · Inativa' : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleToggleCategoryActive(cat)}
                    title={cat.active ? 'Desativar categoria' : 'Ativar categoria'}
                    className="p-2 min-h-[40px] min-w-[40px] rounded-xl text-stone-600 dark:text-stone-300 hover:bg-stone-200/70 dark:hover:bg-stone-700"
                  >
                    {cat.active ? (
                      <PauseCircle className="w-4 h-4 text-amber-600" />
                    ) : (
                      <PlayCircle className="w-4 h-4 text-emerald-600" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditCategory(cat)}
                    title="Editar categoria"
                    className="p-2 min-h-[40px] min-w-[40px] rounded-xl text-stone-600 dark:text-stone-300 hover:bg-stone-200/70 dark:hover:bg-stone-700"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteCategory(cat)}
                    title="Excluir categoria"
                    className="p-2 min-h-[40px] min-w-[40px] rounded-xl text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </Reorder.Item>
            ))}
          </Reorder.Group>
        )}
      </section>

      {/* PRODUCTS SECTION */}
      <section className="bg-white dark:bg-stone-900 border border-stone-200 dark:border-stone-800 rounded-3xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold">
              Produtos ({products.length})
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Gerencie fotos, preços promocionais, estoque, variações e grupos de complementos.
            </p>
          </div>
          <button
            type="button"
            disabled={categories.length === 0}
            onClick={openCreateProduct}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            Novo produto
          </button>
        </div>

        {/* Search & Filters */}
        <div className="grid sm:grid-cols-3 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar produto..."
              className="w-full pl-10 pr-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-sm"
            />
          </div>
          <select
            value={filterCategoryId}
            onChange={(e) => setFilterCategoryId(e.target.value)}
            className="px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-sm"
          >
            <option value="all">Todas as categorias</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value as typeof filterStatus)}
            className="px-3 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-stone-800 text-sm"
          >
            <option value="all">Todos os status</option>
            <option value="active">Disponíveis</option>
            <option value="paused">Pausados</option>
            <option value="out_of_stock">Esgotados</option>
          </select>
        </div>

        {filteredProducts.length === 0 ? (
          <div className="py-10 text-center text-sm text-stone-500 border border-dashed border-stone-200 dark:border-stone-800 rounded-2xl">
            Nenhum produto encontrado com esses filtros.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredProducts.map((prod) => {
              const catName =
                categories.find((c) => c.id === prod.categoryId)?.name || 'Sem categoria';
              const isOutOfStock = prod.stockEnabled && (prod.stockCount ?? 0) <= 0;
              const hasPromo =
                typeof prod.promoPrice === 'number' &&
                prod.promoPrice > 0 &&
                prod.promoPrice < prod.price;
              return (
                <div
                  key={prod.id}
                  className="p-4 rounded-2xl border border-stone-200 dark:border-stone-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-3.5 min-w-0">
                    {prod.imageUrl ? (
                      <img
                        src={prod.imageUrl}
                        alt={prod.name}
                        referrerPolicy="no-referrer"
                        className="w-16 h-16 rounded-xl object-cover shrink-0 bg-stone-100 dark:bg-stone-800"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-xl bg-stone-100 dark:bg-stone-800 flex items-center justify-center shrink-0 text-stone-400">
                        <ImagePlus className="w-5 h-5" />
                      </div>
                    )}
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-bold text-sm truncate">{prod.name}</h3>
                        {!prod.available && (
                          <span className="text-[11px] font-semibold text-amber-600">
                            · Pausado
                          </span>
                        )}
                        {isOutOfStock && (
                          <span className="text-[11px] font-semibold text-red-600">
                            · Esgotado
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                        {catName}
                        {prod.variations && prod.variations.length > 0
                          ? ` · ${prod.variations.length} variações`
                          : ''}
                        {prod.addonGroups && prod.addonGroups.length > 0
                          ? ` · ${prod.addonGroups.length} grupos de adicionais`
                          : ''}
                        {prod.stockEnabled ? ` · Estoque: ${prod.stockCount ?? 0}` : ''}
                      </p>
                      <div className="flex items-center gap-2 text-xs font-bold tabular-nums">
                        {hasPromo ? (
                          <>
                            <span className="text-[#EA1D2C]">
                              {formatCurrencyBRL(prod.promoPrice!)}
                            </span>
                            <span className="line-through text-stone-400 font-normal">
                              {formatCurrencyBRL(prod.price)}
                            </span>
                          </>
                        ) : (
                          <span>{formatCurrencyBRL(prod.price)}</span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleToggleProductAvailable(prod)}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-xl text-xs font-semibold border ${
                        prod.available
                          ? 'border-amber-200 text-amber-700 dark:border-amber-800 dark:text-amber-300'
                          : 'border-emerald-200 text-emerald-700 dark:border-emerald-800 dark:text-emerald-300'
                      }`}
                    >
                      {prod.available ? (
                        <>
                          <PauseCircle className="w-3.5 h-3.5" />
                          Pausar
                        </>
                      ) : (
                        <>
                          <PlayCircle className="w-3.5 h-3.5" />
                          Ativar
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDuplicateProduct(prod)}
                      title="Duplicar produto"
                      className="p-2 min-h-[40px] min-w-[40px] rounded-xl border border-stone-200 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditProduct(prod)}
                      title="Editar produto"
                      className="p-2 min-h-[40px] min-w-[40px] rounded-xl border border-stone-200 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteProduct(prod.id)}
                      title="Excluir produto"
                      className="p-2 min-h-[40px] min-w-[40px] rounded-xl text-red-600 border border-red-200 dark:border-red-900/50 hover:bg-red-50 dark:hover:bg-red-950/30"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* CATEGORY MODAL */}
      {catFormOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <form
            onSubmit={handleSaveCategory}
            className="bg-white dark:bg-stone-900 w-full sm:max-w-md max-md:max-h-[92dvh] max-md:overflow-y-auto max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] rounded-t-3xl sm:rounded-3xl p-6 max-md:p-4 space-y-4 border border-stone-200 dark:border-stone-800"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">
                {editingCat ? 'Editar categoria' : 'Nova categoria'}
              </h3>
              <button
                type="button"
                onClick={() => setCatFormOpen(false)}
                aria-label="Fechar"
                className="p-2 min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl hover:bg-stone-100 dark:hover:bg-stone-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Nome da categoria</label>
              <input
                type="text"
                required
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="Ex.: Burgers Especiais"
                className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
              />
            </div>

            <label className="flex items-center gap-2.5 text-sm font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={catActive}
                onChange={(e) => setCatActive(e.target.checked)}
                className="w-4 h-4 accent-[#EA1D2C]"
              />
              Categoria visível no cardápio
            </label>

            <div className="p-3.5 rounded-2xl bg-stone-50 dark:bg-stone-800/50 border border-stone-200 dark:border-stone-700 space-y-3">
              <label className="flex items-center gap-2.5 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={catScheduleEnabled}
                  onChange={(e) => setCatScheduleEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[#EA1D2C]"
                />
                <Clock className="w-4 h-4 text-stone-500" />
                Restringir por horário de exibição
              </label>

              {catScheduleEnabled && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Início</label>
                    <input
                      type="time"
                      value={catStartTime}
                      onChange={(e) => setCatStartTime(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1">Fim</label>
                    <input
                      type="time"
                      value={catEndTime}
                      onChange={(e) => setCatEndTime(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs"
                    />
                  </div>
                </div>
              )}
            </div>

            {catError && <p className="text-xs font-semibold text-red-600">{catError}</p>}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCatFormOpen(false)}
                className="px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingCat}
                className="px-5 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-semibold disabled:opacity-50"
              >
                {savingCat ? 'Salvando...' : 'Salvar categoria'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PRODUCT MODAL */}
      {prodFormOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <form
            onSubmit={handleSaveProduct}
            className="bg-white dark:bg-stone-900 w-full sm:max-w-2xl max-h-[92vh] max-md:max-h-[92dvh] overflow-y-auto overscroll-contain rounded-t-3xl sm:rounded-3xl p-6 max-md:p-4 max-md:pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] space-y-5 border border-stone-200 dark:border-stone-800"
          >
            <div className="flex items-center justify-between sticky top-0 bg-white dark:bg-stone-900 pb-2 border-b border-stone-100 dark:border-stone-800 z-10">
              <h3 className="font-display text-lg font-bold">
                {editingProd ? 'Editar produto' : 'Novo produto'}
              </h3>
              <button
                type="button"
                onClick={() => setProdFormOpen(false)}
                aria-label="Fechar"
                className="p-2 min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl hover:bg-stone-100 dark:hover:bg-stone-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Image Upload */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
              {prodImageUrl ? (
                <img
                  src={prodImageUrl}
                  alt="Prévia"
                  referrerPolicy="no-referrer"
                  className="w-24 h-24 rounded-2xl object-cover border border-stone-200 dark:border-stone-700 shrink-0"
                />
              ) : (
                <div className="w-24 h-24 rounded-2xl bg-stone-100 dark:bg-stone-800 flex items-center justify-center text-stone-400 shrink-0">
                  <ImagePlus className="w-7 h-7" />
                </div>
              )}
              <div className="flex-1 space-y-2 w-full">
                <label className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold cursor-pointer hover:bg-stone-50 dark:hover:bg-stone-800">
                  <ImagePlus className="w-4 h-4 text-[#EA1D2C]" />
                  {uploadingImg ? 'Comprimindo e enviando...' : 'Enviar foto (máx. 1200px)'}
                  <input
                    type="file"
                    accept="image/*"
                    disabled={uploadingImg}
                    onChange={(e) => void handleImageFileChange(e)}
                    className="hidden"
                  />
                </label>
                <input
                  type="url"
                  value={prodImageUrl.startsWith('data:') ? '' : prodImageUrl}
                  onChange={(e) => setProdImageUrl(e.target.value)}
                  placeholder="Ou cole a URL pública da foto..."
                  className="w-full px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Nome do produto *</label>
                <input
                  type="text"
                  required
                  value={prodName}
                  onChange={(e) => setProdName(e.target.value)}
                  placeholder="Ex.: Smash Duplo Cheddar"
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Categoria *</label>
                <select
                  value={prodCategoryId}
                  onChange={(e) => setProdCategoryId(e.target.value)}
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Descrição</label>
              <textarea
                rows={2}
                value={prodDesc}
                onChange={(e) => setProdDesc(e.target.value)}
                placeholder="Ingredientes, peso e observações de preparo..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Preço (R$) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={prodPrice}
                  onChange={(e) => setProdPrice(e.target.value)}
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Preço promocional</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={prodPromoPrice}
                  onChange={(e) => setProdPromoPrice(e.target.value)}
                  placeholder="Opcional"
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm font-mono"
                />
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className="block text-xs font-semibold mb-1">Preparo (min)</label>
                <input
                  type="number"
                  min="0"
                  max="300"
                  value={prodPrepTime}
                  onChange={(e) => setProdPrepTime(e.target.value)}
                  className="w-full px-3.5 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-sm font-mono"
                />
              </div>
            </div>

            {/* Availability & Stock */}
            <div className="p-4 rounded-2xl bg-stone-50 dark:bg-stone-800/40 border border-stone-200 dark:border-stone-700 flex flex-wrap items-center justify-between gap-4">
              <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={prodAvailable}
                  onChange={(e) => setProdAvailable(e.target.checked)}
                  className="w-4 h-4 accent-[#EA1D2C]"
                />
                Item disponível para venda
              </label>

              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prodStockEnabled}
                    onChange={(e) => setProdStockEnabled(e.target.checked)}
                    className="w-4 h-4 accent-[#EA1D2C]"
                  />
                  Controlar estoque
                </label>
                {prodStockEnabled && (
                  <input
                    type="number"
                    min="0"
                    value={prodStockCount}
                    onChange={(e) => setProdStockCount(e.target.value)}
                    className="w-24 px-3 py-1.5 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs font-mono"
                  />
                )}
              </div>
            </div>

            {/* Variations */}
            <div className="space-y-3 border-t border-stone-200 dark:border-stone-800 pt-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-[#EA1D2C]" />
                    Variações de tamanho / porção
                  </h4>
                  <p className="text-[11px] text-stone-500">
                    Quando houver variações, o cliente escolhe uma delas com preço próprio.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setProdVariations((prev) => [
                      ...prev,
                      { id: makeLocalId('var'), name: '', price: Number(prodPrice || 0) },
                    ])
                  }
                  className="px-3 py-1.5 rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
                >
                  + Variação
                </button>
              </div>

              {prodVariations.map((v, idx) => (
                <div key={v.id} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={v.name}
                    onChange={(e) =>
                      setProdVariations((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, name: e.target.value } : item))
                      )
                    }
                    placeholder="Ex.: Grande 8 fatias"
                    className="flex-1 px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs"
                  />
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={v.price}
                    onChange={(e) =>
                      setProdVariations((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, price: Number(e.target.value) } : item
                        )
                      )
                    }
                    className="w-28 px-3 py-2 min-h-[40px] rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-950 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setProdVariations((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="p-2 text-red-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>

            {/* Addon Groups */}
            <div className="space-y-3 border-t border-stone-200 dark:border-stone-800 pt-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold">Grupos de complementos e adicionais</h4>
                  <p className="text-[11px] text-stone-500">
                    Defina obrigatoriedade, mínimo/máximo de escolhas e preço por item.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setProdAddonGroups((prev) => [
                      ...prev,
                      {
                        id: makeLocalId('grp'),
                        name: '',
                        required: false,
                        min: 0,
                        max: 3,
                        options: [{ id: makeLocalId('opt'), name: '', price: 0 }],
                      },
                    ])
                  }
                  className="px-3 py-1.5 rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
                >
                  + Grupo
                </button>
              </div>

              {prodAddonGroups.map((group, gIdx) => (
                <div
                  key={group.id}
                  className="p-4 rounded-2xl border border-stone-200 dark:border-stone-700 bg-stone-50/70 dark:bg-stone-800/40 space-y-3"
                >
                  <div className="grid sm:grid-cols-4 gap-2 items-center">
                    <input
                      type="text"
                      value={group.name}
                      onChange={(e) =>
                        setProdAddonGroups((prev) =>
                          prev.map((g, i) => (i === gIdx ? { ...g, name: e.target.value } : g))
                        )
                      }
                      placeholder="Nome do grupo (ex.: Molhos)"
                      className="sm:col-span-2 px-3 py-2 rounded-xl border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs"
                    />
                    <div className="flex items-center gap-1.5 text-xs">
                      <span>Mín</span>
                      <input
                        type="number"
                        min="0"
                        value={group.min}
                        onChange={(e) =>
                          setProdAddonGroups((prev) =>
                            prev.map((g, i) =>
                              i === gIdx ? { ...g, min: Number(e.target.value) } : g
                            )
                          )
                        }
                        className="w-14 px-2 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs font-mono"
                      />
                      <span>Máx</span>
                      <input
                        type="number"
                        min="1"
                        value={group.max}
                        onChange={(e) =>
                          setProdAddonGroups((prev) =>
                            prev.map((g, i) =>
                              i === gIdx ? { ...g, max: Number(e.target.value) } : g
                            )
                          )
                        }
                        className="w-14 px-2 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs font-mono"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={group.required}
                          onChange={(e) =>
                            setProdAddonGroups((prev) =>
                              prev.map((g, i) =>
                                i === gIdx
                                  ? {
                                      ...g,
                                      required: e.target.checked,
                                      min: e.target.checked ? Math.max(1, g.min) : g.min,
                                    }
                                  : g
                              )
                            )
                          }
                          className="accent-[#EA1D2C]"
                        />
                        Obrigatório
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setProdAddonGroups((prev) => prev.filter((_, i) => i !== gIdx))
                        }
                        className="p-1.5 text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2 pl-2 border-l-2 border-stone-200 dark:border-stone-700">
                    {group.options.map((opt, oIdx) => (
                      <div key={opt.id} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={opt.name}
                          onChange={(e) =>
                            setProdAddonGroups((prev) =>
                              prev.map((g, i) =>
                                i === gIdx
                                  ? {
                                      ...g,
                                      options: g.options.map((o, j) =>
                                        j === oIdx ? { ...o, name: e.target.value } : o
                                      ),
                                    }
                                  : g
                              )
                            )
                          }
                          placeholder="Item adicional"
                          className="flex-1 px-3 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs"
                        />
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={opt.price}
                          onChange={(e) =>
                            setProdAddonGroups((prev) =>
                              prev.map((g, i) =>
                                i === gIdx
                                  ? {
                                      ...g,
                                      options: g.options.map((o, j) =>
                                        j === oIdx ? { ...o, price: Number(e.target.value) } : o
                                      ),
                                    }
                                  : g
                              )
                            )
                          }
                          className="w-24 px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-xs font-mono"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setProdAddonGroups((prev) =>
                              prev.map((g, i) =>
                                i === gIdx
                                  ? {
                                      ...g,
                                      options: g.options.filter((_, j) => j !== oIdx),
                                    }
                                  : g
                              )
                            )
                          }
                          className="p-1.5 text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setProdAddonGroups((prev) =>
                          prev.map((g, i) =>
                            i === gIdx
                              ? {
                                  ...g,
                                  options: [
                                    ...g.options,
                                    { id: makeLocalId('opt'), name: '', price: 0 },
                                  ],
                                }
                              : g
                          )
                        )
                      }
                      className="text-xs font-semibold text-[#EA1D2C] hover:underline"
                    >
                      + Adicionar opção
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {prodError && <p className="text-xs font-semibold text-red-600">{prodError}</p>}

            <div className="flex justify-end gap-2 pt-3 border-t border-stone-200 dark:border-stone-800">
              <button
                type="button"
                onClick={() => setProdFormOpen(false)}
                className="px-4 py-2.5 min-h-[44px] rounded-xl border border-stone-200 dark:border-stone-700 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingProd || uploadingImg}
                className="px-5 py-2.5 min-h-[44px] rounded-xl bg-[#EA1D2C] text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-50"
              >
                {savingProd ? 'Salvando...' : 'Salvar produto'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

import { query } from 'firebase/firestore';

function queryCategories(storeId: string) {
  return query(collection(db, 'stores', storeId, 'categories'), limit(50));
}

function queryProducts(storeId: string) {
  return query(collection(db, 'stores', storeId, 'products'), limit(120));
}
