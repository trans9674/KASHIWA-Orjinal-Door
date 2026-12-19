
import React, { useState, useMemo, useCallback, useEffect } from 'react';
/* UsageLocationを追加 */
import { DoorItem, OrderState, DoorType, EntranceStorage, BaseboardItem, PriceRecord, StorageTypeRecord, ShippingFeeRecord, UsageLocation } from './types';
import { DoorRow } from './components/DoorRow';
import { EntranceStorageSection } from './components/EntranceStorageSection';
import { BusinessDatePicker } from './components/BusinessDatePicker';
import { DataViewerModal } from './components/DataViewerModal';
import { PresentationBoard } from './components/PresentationBoard';
import { COLORS, HANDLE_COLORS, DOOR_SPEC_MASTER, getFrameType, HINGED_HANDLES, SLIDING_HANDLES, DOOR_POINTS, getStoragePoints, getBaseboardPoints, resolveDoorDrawingUrl, getStorageDetailPdfUrl } from './constants';
import { supabase } from './supabase';
import { PDFDocument, degrees } from 'pdf-lib';
import html2pdf from 'html2pdf.js';

const SIMPLE_HANDLE_OPTIONS = ["セラミックホワイト", "マットブラック", "サテンニッケル"];
const PB_OPTIONS = ["9.5", "12.5", "15.0"];

const generateId = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return Math.random().toString(36).substring(2) + Date.now().toString(36);
};

const FileAttachmentArea = ({ title, file, setFile }: { title: string, file: File | null, setFile: (f: File | null) => void }) => {
  const [isDragging, setIsDragging] = React.useState(false);
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      const f = e.dataTransfer.files[0];
      if (['application/pdf', 'image/jpeg', 'image/jpg'].includes(f.type)) {
        if (f.size <= 5 * 1024 * 1024) setFile(f);
        else alert('ファイルサイズは5MB以下にしてください。');
      } else alert('PDF、JPG、JPEGのみ対応しています。');
    }
  };
  if (file) {
    return (
      <div className="bg-green-50 p-4 rounded-xl border border-green-200 text-sm">
        <div className="flex justify-between items-center mb-2">
           <span className="font-bold text-green-700 truncate">{file.name}</span>
           <button onClick={() => setFile(null)} className="text-red-500 text-xs font-bold underline">削除</button>
        </div>
        <div className="text-xs text-green-700">{(file.size / 1024 / 1024).toFixed(2)} MB</div>
      </div>
    );
  }
  return (
    <div onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }} onDragLeave={() => setIsDragging(false)} onDrop={handleDrop} className={`border-2 border-dashed p-6 rounded-xl text-center transition-all ${isDragging ? 'border-blue-500 bg-blue-50' : 'border-[#E5E5E7] bg-[#F5F5F7]'}`}>
        <p className="text-sm font-bold mb-2">{title}</p>
        <label className="bg-white border border-[#E5E5E7] px-4 py-2 rounded-md text-xs font-bold cursor-pointer hover:bg-[#F5F5F7]">
          ファイルを選択
          <input type="file" accept=".pdf,.jpg,.jpeg" onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) {
              if (f.size <= 5 * 1024 * 1024) setFile(f);
              else alert('ファイルサイズは5MB以下にしてください。');
            }
          }} className="hidden"/>
        </label>
        <p className="text-[10px] text-[#86868B] mt-2">PDF / JPG / JPEG 対応</p>
    </div>
  );
};

// Canvasを使ってオーバーレイ画像（WD番号や仕様詳細）を生成するヘルパー関数
const createDoorOverlayImage = async (door: DoorItem, index: number, siteName: string): Promise<string> => {
    const canvas = document.createElement('canvas');
    const scale = 3; // 高解像度化
    // 幅を30%縮小: 1300 * 0.7 = 910
    const width = 910 * scale; 
    const height = 80 * scale;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    
    ctx.scale(scale, scale);
    ctx.textBaseline = 'middle';
    
    // --- WD Box (左側) ---
    const wdX = 2; const wdY = 2; const wdW = 100; const wdH = 50;
    
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(wdX, wdY, wdW, wdH);
    ctx.strokeStyle = '#1d4ed8'; // Blue
    ctx.lineWidth = 2;
    ctx.strokeRect(wdX, wdY, wdW, wdH);
    
    // Text WD
    ctx.font = 'bold 24px "Noto Sans JP", sans-serif';
    ctx.fillStyle = '#1d4ed8';
    ctx.textAlign = 'center';
    const wdLabel = door.wdNumber || `WD${index + 1}`;
    ctx.fillText(wdLabel, wdX + wdW/2, wdY + wdH/2 + 2);
    
    // --- Details Box (右側) ---
    // 幅を30%縮小: 1180 * 0.7 = 826 -> 790 (余白調整)
    const detX = wdX + wdW + 10; const detY = 2; const detW = 790; const detH = 60;
    
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(detX, detY, detW, detH);
    ctx.strokeStyle = '#1d4ed8';
    ctx.strokeRect(detX, detY, detW, detH);
    
    // Text Details Helpers
    ctx.textAlign = 'left';
    const row1Y = detY + 18;
    const row2Y = detY + 44;
    
    const drawLabelValue = (x: number, y: number, label: string, value: string, color: string = '#000') => {
        ctx.font = 'normal 10px "Noto Sans JP", sans-serif';
        ctx.fillStyle = '#666';
        ctx.fillText(label, x, y);
        const labelWidth = ctx.measureText(label).width;
        
        ctx.font = 'bold 12px "Noto Sans JP", sans-serif';
        ctx.fillStyle = color;
        ctx.fillText(value, x + labelWidth + 6, y);

        const valueWidth = ctx.measureText(value).width;
        return labelWidth + 6 + valueWidth;
    };

    const itemGap = 20; // 項目間の余白

    // Row 1
    let curX = detX + 10;
    let w = 0;
    w = drawLabelValue(curX, row1Y, "物件名", siteName || ''); curX += w + itemGap;
    w = drawLabelValue(curX, row1Y, "部屋名", door.roomName || ''); curX += w + itemGap;
    w = drawLabelValue(curX, row1Y, "種類", door.type); curX += w + itemGap;
    w = drawLabelValue(curX, row1Y, "デザイン", door.design); curX += w + itemGap;
    
    // Size logic
    const wStr = door.width === '特寸' ? `${door.customWidth}㎜特寸` : door.width;
    const hStr = door.height === '特寸' ? `${door.customHeight}㎜特寸` : door.height.replace('H','');
    const sizeColor = (door.width === '特寸' || door.height === '特寸') ? '#ef4444' : '#000';
    drawLabelValue(curX, row1Y, "サイズ", `${wStr}×${hStr}`, sizeColor);

    // Row 2
    curX = detX + 10;
    // Frame text construction
    let frameText = door.frameType;
    let frameColor = '#000';
    const opts = [];
    if(door.isUndercut) opts.push(`UC${door.undercutHeight}`);
    if(door.isFrameExtended) {
       if(door.domaExtensionType === 'none') opts.push('土間');
       else opts.push(`土間+${door.frameExtensionHeight}`);
    }
    if(opts.length > 0) {
      frameText += ` (${opts.join('/')})`;
      frameColor = '#ef4444';
    }

    w = drawLabelValue(curX, row2Y, "枠仕様", frameText, frameColor); curX += w + itemGap;
    w = drawLabelValue(curX, row2Y, "吊元", door.hangingSide); curX += w + itemGap;
    w = drawLabelValue(curX, row2Y, "色", `${door.doorColor}(枠:${door.frameColor})`); curX += w + itemGap;
    drawLabelValue(curX, row2Y, "ハンドル", door.handleColor);

    return canvas.toDataURL('image/png');
};

const createStorageOverlayImage = async (storage: EntranceStorage, category: string, siteName: string): Promise<string> => {
    const canvas = document.createElement('canvas');
    const scale = 3;
    const width = 800 * scale; 
    const height = 80 * scale;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    
    ctx.scale(scale, scale);
    ctx.textBaseline = 'middle';
    
    // --- ID Box (左側) ---
    const idX = 2; const idY = 2; const idW = 80; const idH = 50;
    
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(idX, idY, idW, idH);
    ctx.strokeStyle = '#ea580c'; // Orange
    ctx.lineWidth = 2;
    // 枠は右側のみ太線っぽく、今回は全体枠
    ctx.strokeRect(idX, idY, idW, idH);
    
    // Text ID
    ctx.font = 'bold 26px "Noto Sans JP", sans-serif';
    ctx.fillStyle = '#ea580c';
    ctx.textAlign = 'center';
    ctx.fillText("GS", idX + idW/2, idY + idH/2 + 2);
    
    // --- Details Box (右側) ---
    const detX = idX + idW + 10; const detY = 2; const detW = 500; const detH = 60;
    
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(detX, detY, detW, detH);
    // 玄関収納は枠なし（CSSに合わせて）だが、視認性のため薄くつけるか、あるいは枠をつける
    ctx.strokeStyle = '#ea580c';
    ctx.strokeRect(detX, detY, detW, detH);

    // Text Details Helpers
    ctx.textAlign = 'left';
    const row1Y = detY + 18;
    const row2Y = detY + 44;
    
    const drawLabelValue = (x: number, y: number, label: string, value: string) => {
        ctx.font = 'normal 10px "Noto Sans JP", sans-serif';
        ctx.fillStyle = '#666';
        ctx.fillText(label, x, y);
        const labelWidth = ctx.measureText(label).width;
        
        ctx.font = 'bold 12px "Noto Sans JP", sans-serif';
        ctx.fillStyle = '#000';
        ctx.fillText(value, x + labelWidth + 6, y);
    };

    // Row 1
    let curX = detX + 15;
    drawLabelValue(curX, row1Y, "物件名", siteName || ''); curX += 200;
    drawLabelValue(curX, row1Y, "種類", category);

    // Row 2
    curX = detX + 15;
    drawLabelValue(curX, row2Y, "仕様", storage.size); curX += 200;
    drawLabelValue(curX, row2Y, "色", storage.color);
    
    return canvas.toDataURL('image/png');
};


const App: React.FC = () => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showUpdate, setShowUpdate] = useState(false);

  useEffect(() => {
    const handler = (e: any) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);

    // Listen for Service Worker update
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready.then(registration => {
        registration.addEventListener('updatefound', () => {
          const newWorker = registration.installing;
          newWorker?.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              setShowUpdate(true);
            }
          });
        });
      });
      
      // Check already waiting SW
      navigator.serviceWorker.getRegistration().then(reg => {
        if (reg?.waiting) {
          setShowUpdate(true);
        }
      });
    }

    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleUpdateApp = () => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration().then(reg => {
        if (reg?.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          window.location.reload();
        } else {
          window.location.reload();
        }
      });
    } else {
      window.location.reload();
    }
  };

  const handleInstallApp = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setDeferredPrompt(null);
      }
    } else {
      if (showUpdate) {
        handleUpdateApp();
      } else {
        // Try to get registration and force update
        if ('serviceWorker' in navigator) {
          try {
            const registrations = await navigator.serviceWorker.getRegistrations();
            if (registrations.length > 0) {
              for (const reg of registrations) {
                await reg.update();
              }
              alert('最新版のチェックを完了しました。\n更新がある場合は次回の起動時に自動で適用されます。\n即座に反映させるには、一度アプリを閉じて再起動してください。');
              window.location.reload();
            } else {
              alert('お使いの環境では、ブラウザのメニューからインストールを行ってください。\n\n・iPhone/iPad: 「共有」ボタン＞「ホーム画面に追加」\n・Android: 「⋮」メニュー＞「アプリをインストール」\n・PC: アドレスバー右側の「インストール」アイコン');
            }
          } catch (e) {
            alert('チェック中にエラーが発生しました。ブラウザのリロードをお試しください。');
          }
        } else {
          alert('お使いの環境ではアプリ（PWA）機能がサポートされていません。通常どおりブラウザでご利用ください。');
        }
      }
    }
    setIsMenuOpen(false);
  };

  const [loading, setLoading] = useState(true);
  const [priceList, setPriceList] = useState<PriceRecord[]>([]);
  const [storageTypes, setStorageTypes] = useState<StorageTypeRecord[]>([]);
  const [shippingFees, setShippingFees] = useState<ShippingFeeRecord[]>([]);
  const [handleMaster, setHandleMaster] = useState<HandleRecord[]>([]);
  const [baseboardMaster, setBaseboardMaster] = useState<BaseboardItem[]>([]);
  const [storageOptionPrices, setStorageOptionPrices] = useState({
    mirror: 11440,
    filler: 2200,
    daiwa_800: 2530,
    daiwa_1200: 3410,
    daiwa_1600: 4070,
    daiwa_2000: 4290
  });
  const [emailSettings, setEmailSettings] = useState({
    toEmail: 'takishita@kashiwa-f.com',
    host: '',
    port: 587,
    user: '',
    pass: '',
    from: ''
  });

  const [isModalOpen, setIsModalOpen] = useState(true);
  const [isInfoModalOpen, setIsInfoModalOpen] = useState(false);
  const [isWakuModalOpen, setIsWakuModalOpen] = useState(false);
  const [isHabakiModalOpen, setIsHabakiModalOpen] = useState(false);
  const [isCornerHabakiModalOpen, setIsCornerHabakiModalOpen] = useState(false);
  const [isDoorStopperSvModalOpen, setIsDoorStopperSvModalOpen] = useState(false);
  const [isDoorStopperBkModalOpen, setIsDoorStopperBkModalOpen] = useState(false);
  const [isHandleModalOpen, setIsHandleModalOpen] = useState(false);
  const [isHardwareModalOpen, setIsHardwareModalOpen] = useState(false);
  const [siteMapFile, setSiteMapFile] = useState<File | null>(null);
  const [floorPlanFile, setFloorPlanFile] = useState<File | null>(null);
  const [isSent, setIsSent] = useState(false);
  const [isColorModalOpen, setIsColorModalOpen] = useState(false);
  const [isEstimateModalOpen, setIsEstimateModalOpen] = useState(false);
  const [isOrderFlowModalOpen, setIsOrderFlowModalOpen] = useState(false);
  const [isMailModalOpen, setIsMailModalOpen] = useState(false);
  const [isEstimateSaved, setIsEstimateSaved] = useState(false);
  const [isPbModalOpen, setIsPbModalOpen] = useState(false);
  const [showPbPrices, setShowPbPrices] = useState(false);
  const [isDataViewerOpen, setIsDataViewerOpen] = useState(false);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState(false);
  
  const [isStorageGuideOpen, setIsStorageGuideOpen] = useState(true);
  const [isBaseboardGuideOpen, setIsBaseboardGuideOpen] = useState(true);

  const [isValidationModalOpen, setIsValidationModalOpen] = useState(false);
  const [validationData, setValidationData] = useState<{
    errors: string[],
    warnings: string[]
  }>({ errors: [], warnings: [] });

  const [initialSettings, setInitialSettings] = useState({
    company: localStorage.getItem('order_company') || '',
    siteName: '',
    contactName: localStorage.getItem('order_contactName') || '',
    phone: localStorage.getItem('order_phone') || '',
    email: localStorage.getItem('order_email') || '',
    defaultHeight: 'H2200',
    defaultDoorColor: COLORS[0],
    defaultHandleColor: SIMPLE_HANDLE_OPTIONS[0],
    defaultBaseboardColor: COLORS[0],
  });

  const [order, setOrder] = useState<OrderState>({
    customerInfo: {
      company: localStorage.getItem('order_company') || '',
      address: localStorage.getItem('order_address_pref') || '',
      siteName: '',
      contactName: localStorage.getItem('order_contactName') || '',
      phone: localStorage.getItem('order_phone') || '',
      email: localStorage.getItem('order_email') || '',
      deliveryDate1: '',
      deliveryDate2: '',
      delivery1Selection: { baseboard: false, storage: false },
      delivery2Selection: { baseboard: false, storage: false },
      ceilingPB: '12.5',
    },
    doors: [],
    storage: {
      type: 'NONE',
      size: 'なし',
      color: COLORS[0],
      basePrice: 0,
      baseRing: 'なし',
      baseRingPrice: 0,
      filler: 'なし',
      fillerPrice: 0,
      fillerCount: 0,
      mirror: 'なし',
      mirrorPrice: 0,
    },
    baseboards: [
      { product: 'スリム巾木(t5.5×H23×L3960)', color: COLORS[0], unitPrice: 980, quantity: 0, unit: '本' },
      { product: 'スリムコーナー巾木', color: COLORS[0], unitPrice: 540, quantity: 0, unit: '個' },
      { product: 'マグネット式ドアストッパー(サテンニッケル)', color: 'サテンニッケル', unitPrice: 990, quantity: 0, unit: '個' },
      { product: 'マグネット式ドアストッパー(マットブラック)', color: 'マットブラック', unitPrice: 990, quantity: 0, unit: '個' },
    ],
    shipping: 0,
    memo: '',
  });

  const [addressPart, setAddressPart] = useState({
    prefecture: localStorage.getItem('order_address_pref') || '',
    detail: ''
  });

  useEffect(() => {
    const info = order.customerInfo;
    localStorage.setItem('order_company', info.company);
    localStorage.setItem('order_contactName', info.contactName);
    localStorage.setItem('order_phone', info.phone);
    localStorage.setItem('order_email', info.email || '');
    localStorage.setItem('order_address_pref', addressPart.prefecture);
  }, [order.customerInfo.company, order.customerInfo.contactName, order.customerInfo.phone, order.customerInfo.email, addressPart.prefecture]);

  useEffect(() => {
    localStorage.setItem('order_company', initialSettings.company);
    localStorage.setItem('order_contactName', initialSettings.contactName);
    localStorage.setItem('order_phone', initialSettings.phone);
    localStorage.setItem('order_email', initialSettings.email || '');
  }, [initialSettings.company, initialSettings.contactName, initialSettings.phone, initialSettings.email]);

  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      try {
        const { data: doorsData, error: doorsError } = await supabase.from('internal_doors').select('*');
        if (doorsError) throw doorsError;
        const mappedDoors: PriceRecord[] = (doorsData || []).map(d => ({
          id: d.id,
          type: d.type,
          location: d.location as UsageLocation,
          design: d.design,
          notes: d.notes || '',
          height: d.height,
          framePrice: d.frame_price,
          doorPrice: d.door_price,
          setPrice: d.set_price,
          imageUrl: d.image_url,
          pbImageUrl: d.pb_image_url,
          pbImageUrlL: d.pb_image_url_l,
          pbImageUrlR: d.pb_image_url_r
        }));
        setPriceList(mappedDoors);

        const { data: storageData, error: storageError } = await supabase.from('entrance_storages').select('*');
        if (storageError) throw storageError;
        const mappedStorage: StorageTypeRecord[] = (storageData || []).map(s => ({
          id: s.id,
          name: s.name,
          category: s.category,
          width: s.width,
          price: s.price,
          imageUrl: s.image_url,
          pbImageUrl: s.pb_image_url
        }));
        if (!mappedStorage.find(s => s.id === 'NONE')) {
          mappedStorage.unshift({ id: "NONE", name: "なし", category: "なし", width: 0, price: 0 });
        }
        setStorageTypes(mappedStorage);

        const { data: shippingData, error: shippingError } = await supabase.from('shipping_fees').select('*').order('id');
        if (shippingError) throw shippingError;
        setShippingFees(shippingData as ShippingFeeRecord[]);

        try {
          const { data: hData } = await supabase.from('handle_master').select('*');
          if (hData && hData.length > 0) {
            setHandleMaster(hData.map(h => ({ 
              id: h.id, 
              name: h.name.replace('・戸当り', ''), 
              pbImageUrl: h.pb_image_url 
            })));
          } else {
            // Default from constants
            setHandleMaster([
              "セラミックホワイト(PC-422-001)",
              "マットブラック(PC-422-003)",
              "サテンニッケル(PC-422-XN)",
              "セラミックホワイト(丁番サテンニッケル色)",
              "マットブラック(丁番ブラック色)",
              "サテンニッケル(丁番サテンニッケル色)",
              "J型取手"
            ].map(name => ({ id: name, name })));
          }
        } catch (e) {
          console.warn('handle_master not available yet');
          setHandleMaster([
            "セラミックホワイト(PC-422-001)",
            "マットブラック(PC-422-003)",
            "サテンニッケル(PC-422-XN)",
            "セラミックホワイト(丁番サテンニッケル色)",
            "マットブラック(丁番ブラック色)",
            "サテンニッケル(丁番サテンニッケル色)",
            "J型取手"
          ].map(name => ({ id: name, name })));
        }

        try {
          const { data: bData } = await supabase.from('baseboard_master').select('*');
          if (bData && bData.length > 0) {
            // __storage_options_config__ レコードの処理
            const configRecord = bData.find(b => b.product === '__storage_options_config__');
            if (configRecord && configRecord.pb_image_url) {
              try {
                const config = JSON.parse(configRecord.pb_image_url);
                setStorageOptionPrices(prev => ({ ...prev, ...config }));
              } catch (e) {
                console.warn('Failed to parse __storage_options_config__', e);
              }
            }

            // __email_settings_config__ レコードの処理
            const emailConfigRecord = bData.find(b => b.product === '__email_settings_config__');
            if (emailConfigRecord && emailConfigRecord.pb_image_url) {
              try {
                const emailConfig = JSON.parse(emailConfigRecord.pb_image_url);
                setEmailSettings(prev => ({ ...prev, ...emailConfig }));
              } catch (e) {
                console.warn('Failed to parse __email_settings_config__', e);
              }
            }

            const filteredBData = bData.filter(b => b.product !== '__storage_options_config__');
            const mappedBaseboardMaster = filteredBData.map(b => {
              let unitPrice = 0;
              let unit = '';
              let pbImageUrl = b.pb_image_url;

              // デフォルト設定
              if (b.product.includes('スリム巾木')) { unitPrice = 980; unit = '本'; }
              else if (b.product.includes('スリムコーナー巾木')) { unitPrice = 540; unit = '個'; }
              else if (b.product.includes('マグネット式ドアストッパー')) { unitPrice = 990; unit = '個'; }

              if (b.pb_image_url && b.pb_image_url.startsWith('{')) {
                try {
                  const meta = JSON.parse(b.pb_image_url);
                  unitPrice = meta.price ?? unitPrice;
                  unit = meta.unit ?? unit;
                  pbImageUrl = meta.imageUrl ?? '';
                } catch (e) {
                  console.warn('Failed to parse JSON pb_image_url for', b.product, e);
                }
              }

              return {
                product: b.product,
                color: '',
                unitPrice,
                quantity: 0,
                unit,
                pbImageUrl
              };
            });

            setBaseboardMaster(mappedBaseboardMaster);

            // 現在のオーダーの巾木価格をデータベースの値と同期
            setOrder(prev => {
              const updatedBaseboards = prev.baseboards.map(ob => {
                const masterItem = mappedBaseboardMaster.find(m => m.product === ob.product);
                if (masterItem) {
                  return {
                    ...ob,
                    unitPrice: masterItem.unitPrice,
                    unit: masterItem.unit
                  };
                }
                return ob;
              });
              return { ...prev, baseboards: updatedBaseboards };
            });

          } else {
            setBaseboardMaster([
              { product: 'スリム巾木(t5.5×H23×L3960)', color: '', unitPrice: 980, quantity: 0, unit: '本' },
              { product: 'スリムコーナー巾木', color: '', unitPrice: 540, quantity: 0, unit: '個' },
              { product: 'マグネット式ドアストッパー(サテンニッケル)', color: '', unitPrice: 990, quantity: 0, unit: '個' },
              { product: 'マグネット式ドアストッパー(マットブラック)', color: '', unitPrice: 990, quantity: 0, unit: '個' }
            ]);
          }
        } catch (e) {
          console.warn('baseboard_master not available yet', e);
          setBaseboardMaster([
            { product: 'スリム巾木(t5.5×H23×L3960)', color: '', unitPrice: 980, quantity: 0, unit: '本' },
            { product: 'スリムコーナー巾木', color: '', unitPrice: 540, quantity: 0, unit: '個' },
            { product: 'マグネット式ドアストッパー(サテンニッケル)', color: '', unitPrice: 990, quantity: 0, unit: '個' },
            { product: 'マグネット式ドアストッパー(マットブラック)', color: '', unitPrice: 990, quantity: 0, unit: '個' }
          ]);
        }

      } catch (error) {
        console.error('Error fetching data:', error);
        alert('データの取得に失敗しました。');
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, []);

  useEffect(() => {
    if (shippingFees.length === 0) return;
    const address = order.customerInfo.address;
    let matchedFee = 0;
    let longestMatch = -1;
    
    shippingFees.forEach(fee => {
        if (address.startsWith(fee.prefecture)) {
            if (fee.prefecture.length > longestMatch) {
                longestMatch = fee.prefecture.length;
                matchedFee = fee.price;
            }
        }
    });
    
    setOrder(prev => {
        if (prev.shipping === matchedFee) return prev;
        return { ...prev, shipping: matchedFee };
    });
  }, [shippingFees, order.customerInfo.address]);

  const resolveHandleName = (simpleName: string, doorType: string) => {
    if (doorType.includes("折戸") || doorType.includes("物入")) return "J型取手";
    const isSliding = doorType.includes("引") || doorType.includes("引き");
    const list = isSliding ? SLIDING_HANDLES : HINGED_HANDLES;
    return list.find(h => h.startsWith(simpleName)) || list[0];
  };

  const handleStart = () => {
    const defaultType = DoorType.Hinged;
    const defaultSpec = DOOR_SPEC_MASTER[defaultType];
    const defaultDesign = defaultSpec.designs[0]; 
    const initialPrice = priceList.find(p => p.type === defaultType && p.height === initialSettings.defaultHeight && p.design === defaultDesign)?.setPrice || 27300;

    setOrder(prev => ({
      ...prev,
      customerInfo: { 
        ...prev.customerInfo, 
        company: initialSettings.company, 
        siteName: initialSettings.siteName, 
        contactName: initialSettings.contactName,
        phone: initialSettings.phone,
        email: initialSettings.email || ''
      },
      storage: { ...prev.storage, color: initialSettings.defaultDoorColor },
      baseboards: prev.baseboards.map(b => {
        if (b.product.includes('マグネット式ドアストッパー')) return b;
        return { ...b, color: initialSettings.defaultBaseboardColor };
      }),
      doors: [{
        id: generateId(),
        wdNumber: 'WD1',
        roomName: '',
        type: defaultType,
        design: defaultDesign,
        width: '778',
        height: initialSettings.defaultHeight,
        frameType: getFrameType(defaultType, initialSettings.defaultHeight),
        hangingSide: '右吊元(R)',
        doorColor: initialSettings.defaultDoorColor,
        frameColor: initialSettings.defaultDoorColor,
        handleColor: resolveHandleName(initialSettings.defaultHandleColor, defaultType),
        specialNotes: '',
        price: initialPrice,
        isUndercut: false,
        undercutHeight: 120,
        isFrameExtended: false,
        frameExtensionHeight: 130,
      }]
    }));
    setIsModalOpen(false);
  };

  const getNextAvailableWdNumber = (existingDoors: DoorItem[]): string => {
    const used = new Set(existingDoors.map((d, idx) => d.wdNumber || `WD${idx + 1}`));
    let num = 1;
    while (used.has(`WD${num}`)) {
      num++;
    }
    return `WD${num}`;
  };

  const addDoorRow = () => {
    const defaultType = DoorType.Hinged;
    const defaultSpec = DOOR_SPEC_MASTER[defaultType];
    const defaultDesign = defaultSpec.designs[0];
    const initialPrice = priceList.find(p => p.type === defaultType && p.height === initialSettings.defaultHeight && p.design === defaultDesign)?.setPrice || 27300;
    
    setOrder(prev => ({
      ...prev,
      doors: [...prev.doors, {
        id: generateId(),
        wdNumber: getNextAvailableWdNumber(prev.doors),
        roomName: '',
        type: defaultType,
        design: defaultDesign,
        width: '778', 
        height: initialSettings.defaultHeight,
        frameType: getFrameType(defaultType, initialSettings.defaultHeight),
        hangingSide: '右吊元(R)',
        doorColor: initialSettings.defaultDoorColor,
        frameColor: initialSettings.defaultDoorColor,
        handleColor: resolveHandleName(initialSettings.defaultHandleColor, defaultType),
        specialNotes: '',
        price: initialPrice,
        isUndercut: false,
        undercutHeight: 120,
        isFrameExtended: false,
        frameExtensionHeight: 130,
      }]
    }));
  };

  const updateDoor = useCallback((id: string, updates: Partial<DoorItem>) => {
    setOrder(prev => ({ ...prev, doors: prev.doors.map(d => d.id === id ? { ...d, ...updates } : d) }));
  }, []);

  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);

  const removeDoor = useCallback((id: string) => {
    setDeleteTargetId(id);
  }, []);

  const confirmDeleteDoor = useCallback(() => {
    if (deleteTargetId) {
      setOrder(prev => ({ ...prev, doors: prev.doors.filter(d => d.id !== deleteTargetId) }));
      setDeleteTargetId(null);
    }
  }, [deleteTargetId]);

  const cancelDeleteDoor = useCallback(() => {
    setDeleteTargetId(null);
  }, []);

  const handlePrefectureChange = (pref: string) => {
    setAddressPart(prev => {
      const newState = { ...prev, prefecture: pref };
      setOrder(o => ({ ...o, customerInfo: { ...o.customerInfo, address: `${newState.prefecture}${newState.detail}` } }));
      return newState;
    });
  };

  const handleAddressDetailChange = (detail: string) => {
    setAddressPart(prev => {
      const newState = { ...prev, detail };
      setOrder(o => ({ ...o, customerInfo: { ...o.customerInfo, address: `${newState.prefecture}${newState.detail}` } }));
      return newState;
    });
  };

  const handleUpdateShipping = async (id: number, newPrice: number) => {
    setShippingFees(prev => prev.map(item => item.id === id ? { ...item, price: newPrice } : item));
    try {
      const { error } = await supabase.from('shipping_fees').update({ price: newPrice }).eq('id', id);
      if (error) console.warn('Failed to update shipping fee in DB:', error.message);
    } catch (e) {
      console.error('Error updating shipping fee:', e);
    }
  };

  const handleDeliveryItemChange = (dateNum: 1 | 2, item: 'baseboard' | 'storage', checked: boolean) => {
    setOrder(prev => {
      const newInfo = { ...prev.customerInfo };
      if (dateNum === 1) {
        newInfo.delivery1Selection = { ...newInfo.delivery1Selection, [item]: checked };
        if (checked) {
          newInfo.delivery2Selection = { ...newInfo.delivery2Selection, [item]: false };
        }
      } else {
        newInfo.delivery2Selection = { ...newInfo.delivery2Selection, [item]: checked };
        if (checked) {
          newInfo.delivery1Selection = { ...newInfo.delivery1Selection, [item]: false };
        }
      }
      return { ...prev, customerInfo: newInfo };
    });
  };

  const totals = useMemo(() => {
    const doorPoints = order.doors.reduce((sum, d) => sum + (DOOR_POINTS[d.type] || 0), 0);
    const storagePoints = getStoragePoints(order.storage.type);
    const totalBaseboardQty = order.baseboards.reduce((sum, b) => b.unit === '本' ? sum + b.quantity : sum, 0);
    const baseboardPoints = getBaseboardPoints(totalBaseboardQty);
    
    const totalPoints = doorPoints + storagePoints + baseboardPoints;
    
    const isShippingSeparate = order.doors.length === 0 && (order.storage.type !== 'NONE' || order.baseboards.reduce((sum, b) => sum + b.quantity, 0) > 0);
    const baseShipping = order.shipping;
    const finalShipping = isShippingSeparate ? 0 : (totalPoints >= 10 ? baseShipping : Math.floor(baseShipping * (totalPoints / 10)));

    const doorSubtotal = order.doors.reduce((sum, d) => sum + d.price, 0);
    const storageSubtotal = order.storage.type === 'NONE' ? 0 : order.storage.basePrice + order.storage.baseRingPrice + (order.storage.fillerPrice * order.storage.fillerCount) + order.storage.mirrorPrice;
    const baseboardSubtotal = order.baseboards.reduce((sum, b) => sum + (b.unitPrice * b.quantity), 0);
    
    const subtotal = doorSubtotal + storageSubtotal + baseboardSubtotal + finalShipping;
    const tax = Math.floor(subtotal * 0.1);
    const total = subtotal + tax;
    
    return { 
      doorSubtotal, 
      storageSubtotal, 
      baseboardSubtotal, 
      subtotal, 
      tax, 
      total, 
      totalPoints, 
      finalShipping,
      isShippingDiscounted: totalPoints > 0 && totalPoints < 10,
      isShippingSeparate
    };
  }, [order]);

  const hasStorage = useMemo(() => order.storage.type !== 'NONE', [order.storage.type]);
  const hasBaseboard = useMemo(() => order.baseboards.reduce((sum, b) => sum + b.quantity, 0) > 0, [order.baseboards]);

  const hasHingedDoor = useMemo(() => order.doors.some(d => d.type === DoorType.Hinged), [order.doors]);

  const isStorageDateSelected = order.customerInfo.delivery1Selection.storage || order.customerInfo.delivery2Selection.storage;
  const isBaseboardDateSelected = order.customerInfo.delivery1Selection.baseboard || order.customerInfo.delivery2Selection.baseboard;

  const showStorageBubble = hasStorage && !isStorageDateSelected && isStorageGuideOpen;
  const showBaseboardBubble = hasBaseboard && !isBaseboardDateSelected && isBaseboardGuideOpen;

  const validateOrder = () => {
    const errors: string[] = [];
    const warnings: string[] = [];
    const basicFields = [
      { key: 'company', label: '会社名' },
      { key: 'siteName', label: '現場名' },
      { key: 'contactName', label: 'ご担当者名' },
      { key: 'phone', label: '電話番号' },
      { key: 'email', label: 'メールアドレス' },
      { key: 'address', label: '納品先住所' },
    ];
    basicFields.forEach(f => { if (!order.customerInfo[f.key as keyof typeof order.customerInfo]) errors.push(`${f.label}が入力されていません。`); });

    if (!order.customerInfo.deliveryDate1 && !order.customerInfo.deliveryDate2) {
      warnings.push('納品希望日が入力されていません。');
    }
    
    if (hasBaseboard && !order.customerInfo.delivery1Selection.baseboard && !order.customerInfo.delivery2Selection.baseboard) {
      warnings.push('巾木の納品希望日（①または②）が選択されていません。');
      setIsBaseboardGuideOpen(true);
    }
    if (hasStorage && !order.customerInfo.delivery1Selection.storage && !order.customerInfo.delivery2Selection.storage) {
      warnings.push('玄関収納の納品希望日（①または②）が選択されていません。');
      setIsStorageGuideOpen(true);
    }

    if (order.shipping === 0) {
      errors.push('送料が計算できません。納品先住所（都道府県）を確認してください。');
    }

    if (order.doors.length === 0 && order.storage.type === 'NONE' && !hasBaseboard) errors.push('商品を選択してください。');
    
    return { errors, warnings };
  };

  const handleOpenEstimate = () => {
    const { errors, warnings } = validateOrder();
    if (errors.length > 0) {
      setValidationData({ errors, warnings });
      setIsValidationModalOpen(true);
      return;
    }
    setIsEstimateModalOpen(true);
  };

  /**
   * 詳細図面を一括でPDF化して出力するハンドラ
   */
  const handleBatchExport = async () => {
    const { errors } = validateOrder();
    if (errors.length > 0) {
      setValidationData({ errors, warnings: [] });
      setIsValidationModalOpen(true);
      return;
    }
    
    setLoading(true);

    try {
      const doc = await PDFDocument.create();
      
      // 内部建具のページ生成
      for (let i = 0; i < order.doors.length; i++) {
        const door = order.doors[i];
        const url = resolveDoorDrawingUrl(door, priceList);
        
        // 1. 図面ファイルの取得
        const res = await fetch(url);
        if (!res.ok) throw new Error(`図面の取得に失敗しました: ${url}`);
        const buffer = await res.arrayBuffer();
        
        const isPdf = url.toLowerCase().endsWith('.pdf');
        
        // 2. オーバーレイ画像の生成
        const overlayDataUrl = await createDoorOverlayImage(door, i, order.customerInfo.siteName);
        const overlayImage = await doc.embedPng(overlayDataUrl);
        
        // 3. ページ作成 (A3 Landscape: 420mm x 297mm -> approx 1190.55 x 841.89 points)
        const pageWidth = 1190.55;
        const pageHeight = 841.89;
        
        let page;
        
        if (isPdf) {
           const externalPdf = await PDFDocument.load(buffer);
           const [embeddedPage] = await doc.embedPdf(externalPdf, [0]); // 最初のページのみ
           page = doc.addPage([pageWidth, pageHeight]);
           
           const { width: srcW, height: srcH } = embeddedPage;
           
           // 縦長の場合は回転させる (幅 < 高さ)
           const shouldRotate = srcW < srcH;
           
           if (shouldRotate) {
             const scale = Math.min(pageWidth / srcH, pageHeight / srcW);
             const destW = srcH * scale;
             const destH = srcW * scale;
             const targetX = (pageWidth - destW) / 2;
             const targetY = (pageHeight - destH) / 2;

             page.drawPage(embeddedPage, {
               x: targetX,
               y: targetY + destH, // -90度回転時の補正
               width: srcW * scale,
               height: srcH * scale,
               rotate: degrees(-90)
             });
           } else {
             const scale = Math.min(pageWidth / srcW, pageHeight / srcH);
             page.drawPage(embeddedPage, {
               x: (pageWidth - srcW * scale) / 2,
               y: (pageHeight - srcH * scale) / 2,
               width: srcW * scale,
               height: srcH * scale
             });
           }
        } else {
           // 画像の場合
           let embeddedImage;
           const contentType = res.headers.get('content-type');
           if (contentType && contentType.includes('png')) {
               embeddedImage = await doc.embedPng(buffer);
           } else {
               embeddedImage = await doc.embedJpg(buffer);
           }
           
           page = doc.addPage([pageWidth, pageHeight]);
           const { width: imgW, height: imgH } = embeddedImage;
           
           // 縦長の場合は回転させる
           const shouldRotate = imgW < imgH;
           
           if (shouldRotate) {
             const scale = Math.min(pageWidth / imgH, pageHeight / imgW);
             const destW = imgH * scale;
             const destH = imgW * scale;
             const targetX = (pageWidth - destW) / 2;
             const targetY = (pageHeight - destH) / 2;

             page.drawImage(embeddedImage, {
               x: targetX,
               y: targetY + destH,
               width: imgW * scale,
               height: imgH * scale,
               rotate: degrees(-90)
             });
           } else {
             const scale = Math.min(pageWidth / imgW, pageHeight / imgH);
             page.drawImage(embeddedImage, {
               x: (pageWidth - imgW * scale) / 2,
               y: (pageHeight - imgH * scale) / 2,
               width: imgW * scale,
               height: imgH * scale
             });
           }
        }
        
        // 4. オーバーレイ情報の描画
        const overlayScale = 0.25; // Canvas解像度が高いため縮小
        const overlayW = overlayImage.width * overlayScale;
        const overlayH = overlayImage.height * overlayScale;
        const xPos = 76; // 27mm
        const yPos = pageHeight - 28 - overlayH; // top 10mm
        
        page.drawImage(overlayImage, {
          x: xPos,
          y: yPos,
          width: overlayW,
          height: overlayH
        });
      }

      // 玄関収納のページ生成
      if (order.storage.type !== 'NONE') {
         const storageRecord = storageTypes.find(s => s.id === order.storage.type);
         const finalUrl = (storageRecord && storageRecord.imageUrl) ? storageRecord.imageUrl : getStorageDetailPdfUrl(order.storage.type);
         
         const res = await fetch(finalUrl);
         if (!res.ok) throw new Error(`図面の取得に失敗しました: ${finalUrl}`);
         const buffer = await res.arrayBuffer();
         const isPdf = finalUrl.toLowerCase().endsWith('.pdf');
         const category = storageRecord?.category || '玄関収納';

         // オーバーレイ生成
         const overlayDataUrl = await createStorageOverlayImage(order.storage, category, order.customerInfo.siteName);
         const overlayImage = await doc.embedPng(overlayDataUrl);

         const pageWidth = 1190.55;
         const pageHeight = 841.89;
         let page;

         // 玄関収納は時計回りに90度回転させて表示（縦長図面を横長用紙に合わせるため）
         if (isPdf) {
            const externalPdf = await PDFDocument.load(buffer);
            const [embeddedPage] = await doc.embedPdf(externalPdf, [0]);
            page = doc.addPage([pageWidth, pageHeight]);
            
            const { width: srcW, height: srcH } = embeddedPage.scale(1.0);
            
            // 90度回転（時計回り）させてフィットさせるため、WとHを入れ替えてスケール計算
            const scale = Math.min(pageWidth / srcH, pageHeight / srcW);
            
            const destW = srcH * scale; // 回転後の幅
            const destH = srcW * scale; // 回転後の高さ
            const targetX = (pageWidth - destW) / 2;
            const targetY = (pageHeight - destH) / 2;

            page.drawPage(embeddedPage, {
              x: targetX,
              y: targetY + destH, // 時計回り90度(-90度)の場合、左下起点が回転後の左上にくるためY補正
              width: srcW * scale,
              height: srcH * scale,
              rotate: degrees(-90)
            });
         } else {
            let embeddedImage;
            const contentType = res.headers.get('content-type');
            if (contentType && contentType.includes('png')) {
                embeddedImage = await doc.embedPng(buffer);
            } else {
                embeddedImage = await doc.embedJpg(buffer);
            }
            page = doc.addPage([pageWidth, pageHeight]);
            const { width: imgW, height: imgH } = embeddedImage.scale(1.0);
            
            const scale = Math.min(pageWidth / imgH, pageHeight / imgW);
            
            const destW = imgH * scale;
            const destH = imgW * scale;
            const targetX = (pageWidth - destW) / 2;
            const targetY = (pageHeight - destH) / 2;

            page.drawImage(embeddedImage, {
              x: targetX,
              y: targetY + destH,
              width: imgW * scale,
              height: imgH * scale,
              rotate: degrees(-90)
            });
         }
         
         const overlayScale = 0.25;
         const overlayW = overlayImage.width * overlayScale;
         const overlayH = overlayImage.height * overlayScale;
         const xPos = 76;
         const yPos = pageHeight - 28 - overlayH;
         
         page.drawImage(overlayImage, {
           x: xPos,
           y: yPos,
           width: overlayW,
           height: overlayH
         });
      }

      // PDF保存と表示
      const pdfBytes = await doc.save();
      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      const blobUrl = URL.createObjectURL(blob);
      window.open(blobUrl, '_blank');

    } catch (e: any) {
      console.error(e);
      alert('PDF作成中にエラーが発生しました。\n・ネットワーク接続を確認してください。\n・サーバーのCORS設定が原因で図面が取得できない可能性があります。\nエラー詳細: ' + e.message);
    } finally {
      setLoading(false);
    }
  };

  const [isSending, setIsSending] = useState(false);
  const [pdfBase64, setPdfBase64] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);

  const generatePdfBlob = async (): Promise<string> => {
    const element = document.getElementById('estimate-content');
    if (!element) throw new Error('見積書が見つかりません');

    const opt = {
      margin: 0,
      filename: '見積書.pdf',
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2 },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
    };

    const pdf = await html2pdf().set(opt).from(element).toPdf().get('pdf');
    const blob = pdf.output('blob');
    
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve((reader.result as string).split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  };

  const handleGenerateAndShowConfirm = async () => {
      setIsGenerating(true);
      try {
          const base64 = await generatePdfBlob();
          setPdfBase64(base64);
          setShowConfirmation(true);
      } catch (error) {
          alert("PDFの生成に失敗しました");
      } finally {
          setIsGenerating(false);
      }
  };

  const directSendMail = async (pdfBase64Data: string) => {
    setIsSending(true);
    try {
        const attachments = [];
        
        if (siteMapFile) {
            const base64 = await new Promise<string>((resolve) => {
                const reader = new FileReader();
                reader.onload = () => resolve((reader.result as string).split(',')[1]);
                reader.readAsDataURL(siteMapFile);
            });
            attachments.push({ filename: siteMapFile.name, base64 });
        }
        
        if (floorPlanFile) {
            const base64 = await new Promise<string>((resolve) => {
                const reader = new FileReader();
                reader.onload = () => resolve((reader.result as string).split(',')[1]);
                reader.readAsDataURL(floorPlanFile);
            });
            attachments.push({ filename: floorPlanFile.name, base64 });
        }

        const subject = `【新規注文依頼】${order.customerInfo.siteName}／${order.customerInfo.company}`;
        const contactEmail = order.customerInfo.email || '';
        const body = `新規注文書作成依頼が届きました。

現場名: ${order.customerInfo.siteName}
依頼会社: ${order.customerInfo.company}
担当者名: ${order.customerInfo.contactName}
電話番号: ${order.customerInfo.phone}
備考: ${order.customerInfo.remarks || 'なし'}

添付資料一覧:
- 見積書PDF
- 現場案内図
- 平面図

■ ご依頼担当者（お問い合わせ先）

会社名：${order.customerInfo.company}
担当者：${order.customerInfo.contactName}
電話番号：${order.customerInfo.phone}
メールアドレス：${contactEmail || '未登録'}

本メールは柏木工オリジナルドア発注システムから自動送信されています。`;
        
        const targetToEmail = emailSettings.toEmail || process.env.VITE_ALLOWED_TO_EMAIL || 'takishita@kashiwa-f.com';
        const response = await fetch('/api/send-mail', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                to: targetToEmail,
                cc: contactEmail || undefined,
                replyTo: contactEmail || undefined,
                subject,
                text: body,
                pdfBase64: pdfBase64Data,
                filename: `${order.customerInfo.siteName}_柏木工見積書.pdf`,
                attachments
            })
        });
        
        const result = await response.json();
        if (result.success) {
            setIsSent(true);
        } else {
            throw new Error(result.error);
        }
    } catch (e: any) {
        console.error(e);
        alert(e.message || "送信に失敗しました。");
    } finally {
        setIsSending(false);
    }
  };

  const handleSendMail = async () => {
    if (!pdfBase64) {
      alert("PDFが生成されていません。");
      return;
    }
    await directSendMail(pdfBase64);
  };


  const processOrderJson = useCallback((json: any) => {
    if (json && typeof json === 'object' && json.customerInfo && json.doors) {
      const usedWds = new Set<string>(
        (json.doors as DoorItem[]).map(d => d.wdNumber).filter((w): w is string => Boolean(w))
      );
      const normalizedDoors = (json.doors as DoorItem[]).map(d => {
        if (d.wdNumber) return d;
        let num = 1;
        while (usedWds.has(`WD${num}`)) num++;
        const assigned = `WD${num}`;
        usedWds.add(assigned);
        return { ...d, wdNumber: assigned };
      });
      setOrder({ ...json, doors: normalizedDoors } as OrderState);
      
      // Restore addressPart (prefecture/detail)
      if (json.customerInfo.address) {
         let longestMatch = -1;
         let matchedPref = '';
         shippingFees.forEach(fee => {
           if (json.customerInfo.address.startsWith(fee.prefecture)) {
             if (fee.prefecture.length > longestMatch) {
               longestMatch = fee.prefecture.length;
               matchedPref = fee.prefecture;
             }
           }
         });
         setAddressPart({
           prefecture: matchedPref,
           detail: json.customerInfo.address.slice(matchedPref.length)
         });
      }
      setIsModalOpen(false); 
      return true;
    }
    return false;
  }, [shippingFees]);

  // PWA Launch Handler support
  useEffect(() => {
    if ('launchQueue' in window) {
      (window as any).launchQueue.setConsumer(async (launchParams: any) => {
        if (launchParams.files.length > 0) {
          const fileHandle = launchParams.files[0];
          const file = await fileHandle.getFile();
          const contents = await file.text();
          try {
            const json = JSON.parse(contents);
            if (processOrderJson(json)) {
              console.log('Successfully launched from file');
            }
          } catch (e) {
            console.error('Launch file error:', e);
          }
        }
      });
    }
  }, [processOrderJson]);

  const handleSaveJson = () => {
    const siteName = order.customerInfo.siteName || '無題';
    const date = new Date().toISOString().split('T')[0];
    const filename = `${siteName}_DOOR${date}.kashiwa`;
    
    const jsonStr = JSON.stringify(order, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/kashiwa' });
    const url = URL.createObjectURL(blob);
    
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleLoadJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const json = JSON.parse(event.target?.result as string);
        if (processOrderJson(json)) {
          alert('データを読み込みました。');
        } else {
          alert('無効なファイル形式です。');
        }
      } catch (err) {
        console.error(err);
        alert('ファイルの読み込みに失敗しました。');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleCeilingPbChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const value = e.target.value;
    setOrder(p => ({ ...p, customerInfo: { ...p.customerInfo, ceilingPB: value } }));
    if (value === '15.0') {
      setIsPbModalOpen(true);
    }
  };

  const handlePrintPdf = () => { window.print(); };

  const handleGeneratePdfPreview = () => {
    const element = document.getElementById('estimate-content');
    if (!element) return;

    const opt = {
      margin: 0,
      filename: '見積書.pdf',
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2 },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
    };

    html2pdf().set(opt).from(element).toPdf().get('pdf').then((pdf: any) => {
        window.open(pdf.output('bloburl'), '_blank');
    });
  };

  const handlePasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (passwordInput === '3005') {
      setIsPasswordModalOpen(false);
      setPasswordInput('');
      setPasswordError(false);
      setTimeout(() => {
        setIsDataViewerOpen(true);
      }, 0);
    } else {
      setPasswordError(true);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-100">
        <div className="text-center">
          <div className="animate-spin rounded-full h-16 w-16 border-t-4 border-b-4 border-blue-600 mx-auto mb-4"></div>
          <p className="text-gray-600 font-bold">データを読み込んでいます...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 font-['Noto_Sans_JP'] print:min-h-0 print:bg-white">
      
      {isPasswordModalOpen && (
        <div className="fixed inset-0 z-[600] flex items-center justify-center bg-black/10 backdrop-blur-md p-4 animate-in fade-in">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-8 relative animate-in zoom-in border border-[#E5E5E7]">
            <button 
              onClick={() => {
                setIsPasswordModalOpen(false);
                setPasswordInput('');
                setPasswordError(false);
              }} 
              className="absolute top-4 right-4 text-[#86868B] hover:text-[#1D1D1F] rounded-full p-2 hover:bg-[#F5F5F7] transition-all"
            >
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
            <div className="text-center mb-8">
              <div className="w-16 h-16 bg-[#F5F5F7] text-[#0071E3] rounded-full flex items-center justify-center mx-auto mb-5 border border-[#E5E5E7]">
                <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>
              </div>
              <h3 className="text-2xl font-bold text-[#1D1D1F] mb-2 tracking-tight">パスワードの入力</h3>
              <p className="text-[#86868B] text-sm font-medium">管理画面にアクセスするにはパスワードを入力してください。</p>
            </div>
            <form onSubmit={handlePasswordSubmit} className="space-y-6">
              <div>
                <input
                  type="password"
                  value={passwordInput}
                  onChange={(e) => {
                    setPasswordInput(e.target.value);
                    setPasswordError(false);
                  }}
                  className={`w-full px-4 py-4 rounded-xl border outline-none transition-all text-center text-2xl tracking-widest ${passwordError ? 'border-red-500 bg-red-50 focus:ring-1 focus:ring-red-500' : 'border-[#E5E5E7] focus:border-[#0071E3] bg-[#F5F5F7] focus:bg-white focus:ring-1 focus:ring-[#0071E3]'}`}
                  placeholder="••••"
                  autoFocus
                />
                {passwordError && (
                  <p className="text-red-600 text-xs mt-3 text-center font-bold">パスワードが間違っています</p>
                )}
              </div>
              <button
                type="submit"
                className="w-full bg-[#1D1D1F] hover:bg-black text-white py-4 rounded-xl font-bold transition-all shadow-sm active:scale-[0.98]"
              >
                確認
              </button>
            </form>
          </div>
        </div>
      )}

      {isPbModalOpen && (
        <PresentationBoard 
          order={order}
          priceList={priceList}
          storageTypes={storageTypes}
          handleMaster={handleMaster}
          baseboardMaster={baseboardMaster}
          initialSettings={initialSettings}
          showPrices={showPbPrices}
          setShowPrices={setShowPbPrices}
          onClose={() => setIsPbModalOpen(false)}
        />
      )}

      {isDataViewerOpen && (
        <DataViewerModal 
          onClose={() => setIsDataViewerOpen(false)} 
          priceList={priceList}
          storageTypes={storageTypes}
          shippingFees={shippingFees}
          handleMaster={handleMaster}
          baseboardRecordMaster={baseboardMaster}
          onUpdateShipping={handleUpdateShipping}
          setPriceList={setPriceList}
          setStorageTypes={setStorageTypes}
          setHandleMaster={setHandleMaster}
          setBaseboardMaster={setBaseboardMaster}
          storageOptionPrices={storageOptionPrices}
          setStorageOptionPrices={setStorageOptionPrices}
          emailSettings={emailSettings}
          setEmailSettings={setEmailSettings}
        />
      )}

      {/* バリデーションエラーモーダル */}
      {isValidationModalOpen && (
        <div className="fixed inset-0 z-[500] flex items-center justify-center bg-black/10 backdrop-blur-md p-4 animate-in fade-in" onClick={() => setIsValidationModalOpen(false)}>
          <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden animate-in zoom-in border border-[#E5E5E7]" onClick={(e) => e.stopPropagation()}>
            <div className="bg-[#F5F5F7] border-b border-[#E5E5E7] px-8 py-5 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="bg-red-500 p-1.5 rounded-full text-white">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                </div>
                <h3 className="text-xl font-bold text-[#1D1D1F] tracking-tight">入力内容の確認が必要です</h3>
              </div>
              <button onClick={() => setIsValidationModalOpen(false)} className="text-[#86868B] hover:text-[#1D1D1F] transition-all p-2 hover:bg-black/[0.05] rounded-full">
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
            <div className="p-8 space-y-8">
              {validationData.errors.length > 0 && (
                <div className="space-y-4">
                  <h4 className="text-[#1D1D1F] font-bold text-[11px] flex items-center gap-2 uppercase tracking-widest border-b border-[#E5E5E7] pb-2">
                    <span className="bg-red-500 w-1.5 h-4 rounded-full"></span>
                    修正が必要な項目 ({validationData.errors.length})
                  </h4>
                  <ul className="space-y-3">
                    {validationData.errors.map((error, idx) => (
                      <li key={idx} className="flex gap-3 text-sm font-medium text-[#1D1D1F] leading-relaxed">
                        <span className="text-red-500 mt-1 shrink-0">•</span>
                        {error}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="bg-[#F5F5F7] p-5 rounded-xl border border-[#E5E5E7] flex items-start gap-4 shadow-sm">
                <div className="bg-[#0071E3] text-white rounded-full p-1.5 shrink-0 mt-0.5 shadow-sm">
                   <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                </div>
                <p className="text-xs font-medium text-[#1D1D1F] leading-relaxed">
                  納品日の不備については、日付選択欄に詳細な案内（吹き出し）が表示されています。
                </p>
              </div>
            </div>
            <div className="p-8 bg-[#F5F5F7] border-t border-[#E5E5E7] flex justify-end">
              <button onClick={() => setIsValidationModalOpen(false)} className="bg-[#1D1D1F] hover:bg-black text-white px-10 py-3 rounded-md text-sm font-bold transition-all active:scale-[0.98] shadow-sm">
                閉じて修正する
              </button>
            </div>
          </div>
        </div>
      )}


{isMailModalOpen && (
        <div className="fixed inset-0 z-[250] flex items-center justify-center bg-black/10 backdrop-blur-md p-4 animate-in fade-in" onClick={() => setIsMailModalOpen(false)}>
          <div className="bg-white p-8 rounded-2xl shadow-2xl max-w-2xl w-full animate-in zoom-in border border-[#E5E5E7]" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center mb-8">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 bg-[#F5F5F7] text-[#0071E3] rounded-full flex items-center justify-center border border-[#E5E5E7] shadow-sm">
                  <svg className="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2-2v10a2 2 0 002 2z" /></svg>
                </div>
                <h3 className="text-2xl font-bold text-[#1D1D1F] tracking-tight">注文書作成依頼</h3>
              </div>
               <button onClick={() => setIsMailModalOpen(false)} className="text-[#86868B] hover:text-[#1D1D1F] rounded-full p-2 hover:bg-[#F5F5F7] transition-all">
                  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
                </button>
            </div>
            
            <div className="space-y-8">


             <div className="space-y-8">
               {isSent ? (
                 <div className="space-y-6 animate-in fade-in">
                    <div className="bg-green-50 p-6 rounded-2xl border border-green-200 text-center">
                      <h3 className="text-xl font-bold text-green-800 mb-2">注文書作成依頼を送信しました</h3>
                      <p className="text-sm text-green-700">現場名: {order.customerInfo.siteName}</p>
                      <p className="text-sm text-green-700">送信先: {emailSettings.toEmail || process.env.VITE_ALLOWED_TO_EMAIL || 'takishita@kashiwa-f.com'}</p>
                      <p className="text-sm text-green-700">添付資料数: 3</p>
                    </div>
                    <div className="flex justify-center">
                      <button onClick={() => { setIsSent(false); setIsMailModalOpen(false); }} className="bg-[#1D1D1F] text-white px-10 py-3 rounded-xl font-bold transition-all hover:bg-black">閉じる</button>
                    </div>
                 </div>
               ) : showConfirmation ? (
                   <div className="space-y-6">
                       <h4 className="font-bold text-[#1D1D1F] text-sm uppercase tracking-widest border-b border-[#E5E5E7] pb-2">■ 依頼内容</h4>
                       <div className="bg-[#F5F5F7] p-5 rounded-xl text-sm space-y-2">
                           <p><strong>現場名:</strong> {order.customerInfo.siteName}</p>
                           <p><strong>依頼会社:</strong> {order.customerInfo.company}</p>
                           <p><strong>担当者名:</strong> {order.customerInfo.representative}</p>
                           <p><strong>依頼先:</strong> 柏木工株式会社</p>
                       </div>
                       
                       <h4 className="font-bold text-[#1D1D1F] text-sm uppercase tracking-widest border-b border-[#E5E5E7] pb-2">■ 添付資料</h4>
                       <div className="space-y-2">
                           <div className="flex items-center justify-between text-sm p-3 bg-green-50 rounded-lg border border-green-100">
                             <span>① 見積書PDF</span>
                             <span className="text-green-700 font-bold">添付済み</span>
                           </div>
                           <div className="flex items-center justify-between text-sm p-3 bg-green-50 rounded-lg border border-green-100">
                             <span>② 現場案内図</span>
                             <span className="text-green-700 font-bold">添付済み</span>
                           </div>
                           <div className="flex items-center justify-between text-sm p-3 bg-green-50 rounded-lg border border-green-100">
                             <span>③ 平面図</span>
                             <span className="text-green-700 font-bold">添付済み</span>
                           </div>
                       </div>
                       
                       <h4 className="font-bold text-[#1D1D1F] text-sm uppercase tracking-widest border-b border-[#E5E5E7] pb-2">■ 送信先</h4>
                       <p className="text-sm">{emailSettings.toEmail || process.env.VITE_ALLOWED_TO_EMAIL || 'takishita@kashiwa-f.com'}</p>
                   </div>
               ) : (
                <div className="space-y-6">
                    <h4 className="font-bold text-[#1D1D1F] text-sm uppercase tracking-widest border-b border-[#E5E5E7] pb-2">■ 添付資料</h4>
                    <div className="space-y-4">
                        <div className="bg-[#F5F5F7] p-4 rounded-xl border border-[#E5E5E7] text-sm">
                           <div className="flex justify-between items-center">
                             <span>① 見積書PDF</span>
                             <span className="text-green-700 font-bold text-xs bg-green-100 px-2 py-1 rounded">自動添付済み</span>
                           </div>
                        </div>
                        <FileAttachmentArea title="② 現場案内図（PDF/JPEG）" file={siteMapFile} setFile={setSiteMapFile} />
                        <FileAttachmentArea title="③ 平面図（PDF/JPEG）" file={floorPlanFile} setFile={setFloorPlanFile} />
                    </div>
                </div>
               )}
             </div>
            </div>

            <div className="mt-10 pt-8 border-t border-[#E5E5E7] flex justify-end gap-4">
              {!isSent && (
                <>
                  <button 
                    onClick={() => setIsMailModalOpen(false)}
                    className="bg-[#F5F5F7] hover:bg-[#E5E5E7] text-[#1D1D1F] px-8 py-3 rounded-md text-sm font-bold transition-all border border-[#E5E5E7]"
                  >
                    キャンセル
                  </button>
                  <button 
                    onClick={async () => {
                        if (!siteMapFile || !floorPlanFile) {
                            alert('現場案内図と平面図を選択してください。');
                            return;
                        }
                        setIsGenerating(true);
                        try {
                            const base64 = await generatePdfBlob();
                            await directSendMail(base64);
                        } catch (error) {
                            alert("PDF生成または送信に失敗しました。再試行してください。");
                            setIsGenerating(false);
                        }
                    }}
                    disabled={isSending || isGenerating || !siteMapFile || !floorPlanFile}
                    className="bg-[#0071E3] hover:bg-[#0077ED] text-white px-10 py-3 rounded-md text-sm font-bold transition-all shadow-sm active:scale-[0.98] disabled:bg-[#F5F5F7] disabled:text-[#D1D1D6] disabled:border-[#E5E5E7] disabled:shadow-none disabled:cursor-not-allowed"
                  >
                    {isSending ? '送信中...' : isGenerating ? 'PDF生成中...' : '注文書の作成を依頼する'}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {isOrderFlowModalOpen && (
        <div 
          className="fixed inset-0 z-[150] bg-black/10 backdrop-blur-md overflow-y-auto no-print animate-in fade-in duration-300 flex justify-center p-4"
          onClick={() => setIsOrderFlowModalOpen(false)}
        >
           <div 
             className="w-full max-w-5xl scale-[0.8] origin-top transition-transform my-auto"
             onClick={(e) => e.stopPropagation()}
           >
             <div className="bg-white rounded-3xl shadow-2xl w-full p-12 relative animate-in zoom-in border border-[#E5E5E7]">
               <button onClick={() => setIsOrderFlowModalOpen(false)} className="absolute top-8 right-8 text-[#86868B] hover:text-[#1D1D1F] rounded-full p-2 hover:bg-[#F5F5F7] transition-all">
                 <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
               </button>
               
               <div className="grid grid-cols-1 lg:grid-cols-3 gap-12">
                <div className="lg:col-span-1 space-y-8">
                  <h3 className="text-3xl font-bold text-[#1D1D1F] border-b border-[#E5E5E7] pb-6 tracking-tight">ご注文フロー確認</h3>
                   <div className="bg-white rounded-2xl border border-[#E5E5E7] overflow-hidden shadow-sm">
                    <h5 className="text-[#0071E3] font-bold p-5 bg-[#F5F5F7] border-b border-[#E5E5E7] flex items-center gap-3 tracking-tight">
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" /></svg>
                      商品に関するお問い合わせ
                    </h5>
                    <div className="p-6 space-y-5">
                      <div>
                        <p className="text-[10px] text-[#86868B] font-bold mb-1 uppercase tracking-widest">担当者</p>
                        <p className="text-xl font-bold text-[#1D1D1F] tracking-tight">柏木工株式会社　滝下</p>
                      </div>
                      <div className="space-y-3">
                        <div className="flex justify-between items-center bg-[#F5F5F7] p-3.5 rounded-xl border border-[#E5E5E7]">
                          <span className="text-[#86868B] font-bold text-[10px] uppercase tracking-widest">TEL</span>
                          <span className="font-mono font-bold text-lg text-[#1D1D1F]">090-3307-6294</span>
                        </div>
                        <div className="flex justify-between items-center bg-[#F5F5F7] p-3.5 rounded-xl border border-[#E5E5E7]">
                          <span className="text-[#86868B] font-bold text-[10px] uppercase tracking-widest">Email</span>
                          <span className="font-mono text-[#0071E3] font-bold break-all text-sm">takishita@kashiwa-f.com</span>
                        </div>
                      </div>
                    </div>
                  </div>
                  
                  <div className="bg-[#F5F5F7] p-6 rounded-2xl border border-[#E5E5E7] text-[#1D1D1F] text-sm leading-relaxed shadow-sm">
                    <p className="font-bold mb-3 flex items-center gap-2 tracking-tight">
                      <svg className="w-5 h-5 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                      ご注意
                    </p>
                    <ul className="list-disc pl-5 space-y-2 text-[#86868B] font-medium">
                      <li>正式発注後の変更・キャンセルは原則お受けできません。仕様や寸法は十分にご確認ください。</li>
                      <li>玄関収納、造作材のみの注文の場合の送料は自動計算ではなく別途計算いたします。</li>
                    </ul>
                  </div>
                </div>

                <div className="lg:col-span-2">
                  <div className="bg-[#1D1D1F] p-10 rounded-3xl shadow-xl text-white h-full border border-black">
                    <h5 className="text-[#86868B] font-bold mb-10 text-xl border-b border-white/10 pb-6 flex items-center gap-3 tracking-tight">
                      <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 18l-6-6m0 0l6-6m-6 6h18" /></svg>
                      ご注文から納品までの流れ
                    </h5>
                    <div className="space-y-0 relative">
                      <div className="absolute left-[19px] top-4 bottom-4 w-px bg-white/10"></div>
                      {[
                        { step: 1, title: "見積書の入力", desc: "アプリ上で仕様を入力し、見積書PDFを作成・保存します。", color: "bg-[#0071E3]", ring: "ring-white/10" },
                        { step: 2, title: "注文書送付依頼を送る", desc: "「注文書送付依頼」ボタンからメールを起動し、見積書PDFと平面図を添付して送信します。", color: "bg-[#0071E3]", ring: "ring-white/10" },
                        { step: 3, title: "見積り確認・図面確認（柏木工側）", desc: "お送りいただいた内容を確認し、詳細図面を作成します。", color: "bg-[#86868B]", ring: "ring-white/10" },
                        { step: 4, title: "正式な注文書を送付いたします", desc: "柏木工より, 図面と正式な注文書をお送りいたします。", color: "bg-[#86868B]", ring: "ring-white/10" },
                        { step: 5, title: "注文書返信により正式発注", desc: "内容をご確認の上、注文書にご捺印いただきご返信ください。この時点で発注確定となります。", color: "bg-[#0071E3]", ring: "ring-white/10" },
                        { step: 6, title: "製作開始", desc: "製作期間（中2週間〜）のカウントを開始します。", color: "bg-[#86868B]", ring: "ring-white/10" },
                        { step: 7, title: "1次納品（枠・巾木）", desc: "現場の進捗に合わせ、枠類を先行納品します。", color: "bg-[#0071E3]", ring: "ring-white/10" },
                        { step: 8, title: "2次納品（ドア本体）", desc: "ドア本体を順次納品し、完了となります。", color: "bg-[#0071E3]", ring: "ring-white/10" },
                      ].map((item, idx) => (
                        <div key={idx} className="flex gap-8 relative z-10 pb-8 last:pb-0 group">
                          <div className={`${item.color} ${item.ring} ring-4 w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-white font-bold shadow-lg text-xs z-10 transition-all group-hover:scale-110`}>
                            {item.step}
                          </div>
                          <div className="flex flex-col pt-1.5 pb-2">
                            <p className="text-lg font-bold leading-none mb-2 tracking-tight">{item.title}</p>
                            <p className="text-sm text-[#86868B] font-medium leading-relaxed">{item.desc}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
              
              <div className="flex justify-center mt-10">
                <button onClick={() => setIsOrderFlowModalOpen(false)} className="bg-[#F5F5F7] hover:bg-[#E5E5E7] text-[#1D1D1F] px-12 py-4 rounded-xl font-bold transition-all text-sm border border-[#E5E5E7] shadow-sm active:scale-[0.98]">
                  閉じる
                </button>
              </div>
            </div>
           </div>
        </div>
      )}

      {isEstimateModalOpen && (
        <div className="fixed inset-0 z-[150] bg-black/10 backdrop-blur-md overflow-y-auto animate-in fade-in duration-300 print:static print:inset-auto print:bg-white print:h-auto print:w-full print:z-[200] print:overflow-visible">
           <style>{`
             @media print {
               @page {
                 size: A4;
                 margin: 10mm;
               }
               body {
                 margin: 0;
                 padding: 0;
                 -webkit-print-color-adjust: exact;
                 print-color-adjust: exact;
                 height: auto !important;
                 overflow: visible !important;
               }
               #root {
                 height: auto !important;
                 overflow: visible !important;
               }
               tr {
                 break-inside: avoid;
                 page-break-inside: avoid;
               }
             }
           `}</style>
           <div className="min-h-screen py-8 px-4 flex flex-col items-center print:block print:h-auto print:p-0">
            <div className="max-w-[1000px] w-full flex flex-col md:flex-row justify-between items-center mb-8 bg-white p-6 rounded-2xl shadow-2xl border border-[#E5E5E7] gap-4 no-print">
              <button onClick={() => setIsEstimateModalOpen(false)} className="flex items-center gap-3 text-[#1D1D1F] hover:text-[#0071E3] font-bold group transition-all">
                <div className="bg-[#F5F5F7] p-2.5 rounded-full group-hover:bg-[#E5E5E7] transition-all border border-[#E5E5E7]">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
                </div>
                戻って修正
              </button>
              <div className="flex flex-wrap justify-center items-center gap-4">
                <button onClick={handlePrintPdf} className="bg-[#1D1D1F] hover:bg-black text-white px-8 py-3 rounded-xl font-bold flex items-center gap-2 shadow-sm transition-all active:scale-[0.98]">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" /></svg>
                  PDF保存
                </button>
                <button onClick={handleGeneratePdfPreview} className="bg-[#0071E3] hover:bg-[#0077ED] text-white px-8 py-3 rounded-xl font-bold flex items-center gap-2 shadow-sm transition-all active:scale-[0.98]">
                   <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>
                   PDFプレビュー
                </button>
                <button onClick={() => { setIsMailModalOpen(true); setIsEstimateSaved(false); setShowConfirmation(false); }} className="bg-[#0071E3] hover:bg-[#0077ED] text-white px-10 py-3 rounded-xl font-bold flex items-center gap-2 shadow-sm transition-all active:scale-[0.98]">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2-2v10a2 2 0 002 2z" /></svg>
                  注文書作成依頼
                </button>
              </div>
            </div>

            <div className="flex justify-center w-full max-w-[1000px] print:block print:w-full print:max-w-none">
              <div id="estimate-content" className="flex-grow w-full flex justify-center print:block">
                <div className="bg-white p-[15mm] shadow-2xl rounded-sm text-[#1D1D1F] w-full max-w-[210mm] min-h-[297mm] flex flex-col relative print:block print:shadow-none print:w-full print:max-w-none print:p-0 print:m-0 print:min-h-0 box-border">
                  <div className="flex justify-between items-start mb-10">
                    <div className="flex-1 mr-8">
                      <h2 className="text-4xl font-bold border-b-4 border-[#1D1D1F] pb-4 mb-6 tracking-tight">御見積書</h2>
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-baseline gap-4">
                            <p className="text-2xl font-bold underline underline-offset-[6px] decoration-1">{order.customerInfo.company} 御中</p>
                            {order.customerInfo.contactName && (
                              <p className="text-xl font-bold underline underline-offset-[6px] decoration-1">{order.customerInfo.contactName} 様</p>
                            )}
                        </div>
                        <div className="flex flex-wrap gap-8 text-sm font-medium">
                            <p className="text-[#86868B]">現場名：<span className="text-[#1D1D1F]">{order.customerInfo.siteName}</span></p>
                            <p className="text-[#86868B]">連絡先：<span className="text-[#1D1D1F] font-mono">{order.customerInfo.phone}</span></p>
                            <p className="text-[#86868B]">天井PB厚：<span className={`font-bold ${order.customerInfo.ceilingPB === '15.0' ? 'text-red-600' : 'text-[#1D1D1F]'}`}>{order.customerInfo.ceilingPB}mm</span></p>
                        </div>
                        <div className="space-y-1 text-sm leading-relaxed">
                          <p className="flex items-center gap-4">
                            <span className="font-bold text-[#86868B] text-[10px] uppercase tracking-widest min-w-[80px]">納品希望日①</span> 
                            <span className="font-mono font-bold">{order.customerInfo.deliveryDate1 || '未指定'}</span>
                            <span className="text-[10px] text-[#86868B] font-medium">（ドア枠
                              {order.customerInfo.delivery1Selection.baseboard ? '・巾木' : ''}
                              {order.customerInfo.delivery1Selection.storage ? '・玄関収納' : ''}
                              ）</span>
                          </p>
                          <p className="flex items-center gap-4">
                            <span className="font-bold text-[#86868B] text-[10px] uppercase tracking-widest min-w-[80px]">納品希望日②</span> 
                            <span className="font-mono font-bold">{order.customerInfo.deliveryDate2 || '未指定'}</span>
                            <span className="text-[10px] text-[#86868B] font-medium">（ドア本体
                              {order.customerInfo.delivery2Selection.baseboard ? '・巾木' : ''}
                              {order.customerInfo.delivery2Selection.storage ? '・玄関収納' : ''}
                              ）</span>
                          </p>
                        </div>
                      </div>
                    </div>
                    <div className="text-right whitespace-nowrap">
                      <p className="text-xs text-[#86868B] mb-3 font-mono">発行日：{new Date().toLocaleDateString('ja-JP')}</p>
                      <p className="font-bold text-xl tracking-tight">柏木工株式会社</p>
                      <p className="text-sm font-medium text-[#86868B] mt-1">担当：滝下</p>
                      <p className="text-sm mt-3 font-mono text-[#1D1D1F]">TEL: 090-3307-6294</p>
                    </div>
                  </div>

                  <div className="bg-[#F5F5F7] p-6 rounded-2xl mb-10 flex justify-between items-center border border-[#E5E5E7] shadow-sm">
                    <span className="text-lg font-bold tracking-tight">御見積下代合計（税込）</span>
                    <span className="text-3xl font-black font-mono tracking-tight text-[#0071E3]">¥{totals.total.toLocaleString()}</span>
                  </div>

                  <div className="mb-6 flex-grow">
                    <h4 className="font-bold border-b border-[#E5E5E7] pb-2 mb-4 text-[#86868B] uppercase tracking-[0.2em] text-[10px]">内訳明細</h4>
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="border-b-2 border-[#1D1D1F] bg-[#F5F5F7]">
                          <th className="py-3 px-3 text-left w-10 text-[#86868B] font-bold">No.</th>
                          <th className="py-3 text-left text-[#86868B] font-bold">品名・仕様</th>
                          <th className="py-3 text-center w-16 text-[#86868B] font-bold">数量</th>
                          <th className="py-3 text-left w-24 text-[#86868B] font-bold">単価</th>
                          <th className="py-3 px-3 text-right w-28 text-[#86868B] font-bold">金額</th>
                        </tr>
                      </thead>
                      <tbody>
                        {order.doors.map((door, idx) => {
                          const isDesignRed = door.design !== 'フラット';
                          const isSizeRed = door.width === '特寸' || door.height === '特寸';
                          const isDoorColorRed = door.doorColor !== initialSettings.defaultDoorColor;
                          const isFrameColorRed = door.frameColor !== initialSettings.defaultDoorColor;
                          const isFrameOptionRed = door.isUndercut || door.isFrameExtended;

                          return (
                            <React.Fragment key={door.id}>
                              <tr className="border-b border-[#E5E5E7] break-inside-avoid page-break-inside-avoid hover:bg-[#F5F5F7]/30 transition-all">
                                  <td className="py-3 px-3 align-top font-mono text-[#86868B]">{door.wdNumber || `WD${idx+1}`}</td>
                                  <td className="py-3 align-top">
                                    <div className="font-bold text-sm tracking-tight">{door.type} {door.roomName}</div>
                                    <div className="text-[10px] text-[#86868B] mt-1 flex flex-wrap gap-x-4 gap-y-0.5 leading-relaxed font-medium">
                                       <span className={isDesignRed ? 'text-red-600 font-bold' : ''}>デザイン: {door.design}</span>
                                       <span className={isSizeRed ? 'text-red-600 font-bold' : ''}>サイズ: {door.width==='特寸'?`W${door.customWidth}㎜特寸`:door.width} × {door.height==='特寸'?`H${door.customHeight}㎜特寸`:door.height}</span>
                                       <span>吊元: {door.hangingSide}</span>
                                       <span className={door.handleColor !== "J型取手" && !door.handleColor.includes(initialSettings.defaultHandleColor) ? 'text-red-600 font-bold' : ''}>ハンドル: {door.handleColor}</span>
                                       <span className={isFrameOptionRed ? 'text-red-600 font-bold' : ''}>枠: {door.frameType}
                                         {(door.isUndercut || door.isFrameExtended) && (
                                           <span className="text-red-600 font-bold ml-1">
                                             ※{door.isUndercut ? `アンダーカット${door.undercutHeight}mm` : ''}
                                             {door.isUndercut && door.isFrameExtended ? '/' : ''}
                                             {door.isFrameExtended ? `土間${door.frameExtensionHeight}mm` : ''}
                                           </span>
                                         )}
                                       </span>
                                       <span>
                                         <span className={isDoorColorRed ? 'text-red-600 font-bold' : ''}>色: {door.doorColor}</span>
                                         <span className={isFrameColorRed ? 'text-red-600 font-bold ml-1' : 'ml-1'}>(枠:{door.frameColor})</span>
                                       </span>
                                       {door.remarks && <span className="text-red-600 font-bold">備考: {door.remarks}</span>}
                                       {door.specialNotes && <span className="text-red-500 font-bold">特記: {door.specialNotes}</span>}
                                    </div>
                                  </td>
                                  <td className="py-3 align-top text-center font-medium">1式</td>
                                  <td className="py-3 align-top text-left font-mono text-sm">¥{door.price.toLocaleString()}</td>
                                  <td className="py-3 px-3 align-top text-right font-bold font-mono text-sm">¥{door.price.toLocaleString()}</td>
                              </tr>
                            </React.Fragment>
                          );
                        })}

                        {order.storage.type !== 'NONE' && (
                          <>
                            <tr className="border-b border-[#E5E5E7] hover:bg-[#F5F5F7]/30 transition-all">
                               <td className="py-3 px-3 align-top font-mono text-[#86868B]">GS</td>
                               <td className="py-3 align-top">
                                  <div className="font-bold text-sm tracking-tight">玄関収納 本体</div>
                                  <div className="text-[10px] text-[#86868B] mt-1 font-medium">
                                     {order.storage.type} / {order.storage.size} / {order.storage.color}
                                  </div>
                               </td>
                               <td className="py-3 align-top text-center font-medium">1式</td>
                               <td className="py-3 align-top text-left font-mono text-sm">¥{order.storage.basePrice.toLocaleString()}</td>
                               <td className="py-3 px-3 align-top text-right font-bold font-mono text-sm">¥{order.storage.basePrice.toLocaleString()}</td>
                            </tr>
                             {order.storage.baseRingPrice > 0 && (
                               <tr className="border-b border-[#E5E5E7] hover:bg-[#F5F5F7]/30 transition-all">
                                 <td className="py-2 align-top"></td>
                                 <td className="py-2 align-top text-[#86868B] pl-4 text-[10px] font-medium">└ 台輪あり ({order.storage.baseRing})</td>
                                 <td className="py-2 align-top text-center font-medium">1式</td>
                                 <td className="py-2 align-top text-left font-mono text-sm">¥{order.storage.baseRingPrice.toLocaleString()}</td>
                                 <td className="py-2 px-3 align-top text-right font-bold font-mono text-sm">¥{order.storage.baseRingPrice.toLocaleString()}</td>
                               </tr>
                            )}
                            {order.storage.mirrorPrice > 0 && (
                               <tr className="border-b border-[#E5E5E7] hover:bg-[#F5F5F7]/30 transition-all">
                                 <td className="py-2 align-top"></td>
                                 <td className="py-2 align-top text-[#86868B] pl-4 text-[10px] font-medium">└ ミラーあり ({order.storage.mirror})</td>
                                 <td className="py-2 align-top text-center font-medium">1式</td>
                                 <td className="py-2 align-top text-left font-mono text-sm">¥{order.storage.mirrorPrice.toLocaleString()}</td>
                                 <td className="py-2 px-3 align-top text-right font-bold font-mono text-sm">¥{order.storage.mirrorPrice.toLocaleString()}</td>
                               </tr>
                            )}
                            {order.storage.fillerCount > 0 && (
                               <tr className="border-b border-[#E5E5E7] hover:bg-[#F5F5F7]/30 transition-all">
                                 <td className="py-2 align-top"></td>
                                 <td className="py-2 align-top text-[#86868B] pl-4 text-[10px] font-medium">└ フィラー</td>
                                 <td className="py-2 align-top text-center font-medium">{order.storage.fillerCount}個</td>
                                 <td className="py-2 align-top text-left font-mono text-sm">¥{order.storage.fillerPrice.toLocaleString()}</td>
                                 <td className="py-2 px-3 align-top text-right font-bold font-mono text-sm">¥{(order.storage.fillerPrice * order.storage.fillerCount).toLocaleString()}</td>
                               </tr>
                            )}
                          </>
                        )}

                        {order.baseboards.map((item, idx) => {
                           if (item.quantity === 0) return null;
                           return (
                              <tr key={idx} className="border-b border-[#E5E5E7] hover:bg-[#F5F5F7]/30 transition-all">
                                 <td className="py-3 px-3 align-top font-mono text-[#86868B]">{idx===0 ? 'Z1' : 'Z2'}</td>
                                 <td className="py-3 align-top">
                                    <div className="font-bold text-sm tracking-tight">{item.product}</div>
                                    <div className="text-[10px] text-[#86868B] mt-1 font-medium">{item.color}</div>
                                 </td>
                                 <td className="py-3 align-top text-center font-medium">{item.quantity}{item.unit}</td>
                                 <td className="py-3 align-top text-left font-mono text-sm">¥{item.unitPrice.toLocaleString()}</td>
                                 <td className="py-3 px-3 align-top text-right font-bold font-mono text-sm">¥{(item.unitPrice * item.quantity).toLocaleString()}</td>
                              </tr>
                           );
                        })}

                        {order.shipping > 0 && (
                            <tr className="border-b border-[#E5E5E7] hover:bg-[#F5F5F7]/30 transition-all">
                               <td className="py-3 px-3 align-top font-mono text-[#86868B]">他</td>
                               <td className="py-3 align-top">
                                 <div className="font-bold text-sm tracking-tight">運搬諸経費（点数計算: {totals.totalPoints}点）</div>
                                 <div className="text-[10px] text-[#86868B] mt-1 font-medium">
                                   納品先: {order.customerInfo.address}
                                   {totals.isShippingDiscounted && !totals.isShippingSeparate && ` (送料算定点数: ${totals.totalPoints}/10)`}
                                 </div>
                               </td>
                               <td className="py-3 align-top text-center font-medium">1式</td>
                               <td className="py-3 align-top text-left font-mono text-sm">{totals.isShippingSeparate ? '【別途】' : `¥${totals.finalShipping.toLocaleString()}`}</td>
                               <td className="py-3 px-3 align-top text-right font-bold font-mono text-sm">{totals.isShippingSeparate ? '【別途】' : `¥${totals.finalShipping.toLocaleString()}`}</td>
                            </tr>
                        )}
                        
                        <tr className="border-t-2 border-[#1D1D1F]">
                          <td colSpan={2}></td>
                          <td colSpan={2} className="py-3 px-3 text-right text-[10px] font-bold text-[#86868B] uppercase tracking-wider">小計 (税抜)</td>
                          <td className="py-3 px-3 text-right font-mono text-sm font-bold">¥{totals.subtotal.toLocaleString()}</td>
                        </tr>
                        <tr className="border-b border-[#E5E5E7]">
                          <td colSpan={2}></td>
                          <td colSpan={2} className="py-3 px-3 text-right text-[10px] font-bold text-[#86868B] uppercase tracking-wider">消費税 (10%)</td>
                          <td className="py-3 px-3 text-right font-mono text-sm font-bold">¥{totals.tax.toLocaleString()}</td>
                        </tr>
                        <tr className="bg-[#F5F5F7]/50 font-bold">
                          <td colSpan={2}></td>
                          <td colSpan={2} className="py-4 px-3 text-right text-sm tracking-tight">合計 (税込)</td>
                          <td className="py-4 px-3 text-right font-mono text-xl text-[#0071E3]">¥{totals.total.toLocaleString()}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  <div className="border-t-2 border-[#E5E5E7] pt-6 print:break-inside-avoid">
                    <h4 className="font-bold text-[10px] text-[#86868B] mb-3 uppercase tracking-widest">備考 / メモ</h4>
                    <textarea
                      className="w-full h-32 p-4 border border-[#E5E5E7] rounded-2xl resize-none focus:ring-1 focus:ring-[#0071E3] outline-none text-xs print:border print:border-[#E5E5E7] print:text-[#1D1D1F] bg-[#F5F5F7]/30 transition-all"
                      placeholder="特記事項やご要望があればご記入ください。"
                      value={order.memo}
                      onChange={(e) => setOrder(prev => ({ ...prev, memo: e.target.value }))}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      
       {isHardwareModalOpen && (
        <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/10 backdrop-blur-md p-4 animate-in fade-in" onClick={() => setIsHardwareModalOpen(false)}>
           <div className="relative bg-white p-2 rounded-2xl shadow-2xl max-w-5xl w-full animate-in zoom-in border border-[#E5E5E7]" onClick={(e) => e.stopPropagation()}>
            <button className="absolute -top-12 right-0 text-white hover:text-[#E5E5E7] transition-all p-2" onClick={() => setIsHardwareModalOpen(false)}>
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
            <div className="bg-[#F5F5F7] p-5 border-b border-[#E5E5E7] rounded-t-xl">
              <h4 className="text-center font-bold text-[#1D1D1F] tracking-tight">ハンドル・ハードウェア一覧</h4>
            </div>
            <img src="http://25663cc9bda9549d.main.jp/aistudio/door/hardware.JPG" alt="ハードウェア一覧" className="w-full h-auto rounded-b-xl shadow-sm" />
          </div>
        </div>
      )}
      {isHandleModalOpen && (
        <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/10 backdrop-blur-md p-4 animate-in fade-in" onClick={() => setIsHandleModalOpen(false)}>
           <div className="relative bg-white p-2 rounded-2xl shadow-2xl max-w-lg w-full animate-in zoom-in border border-[#E5E5E7]" onClick={(e) => e.stopPropagation()}>
            <button className="absolute -top-12 right-0 text-white hover:text-[#E5E5E7] transition-all p-2" onClick={() => setIsHandleModalOpen(false)}>
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
            <div className="bg-[#F5F5F7] p-5 border-b border-[#E5E5E7] rounded-t-xl">
              <h4 className="text-center font-bold text-[#1D1D1F] tracking-tight text-sm">J型取手 形状確認</h4>
              <p className="text-[10px] text-center text-[#86868B] mt-1 font-medium">折戸・物入の標準仕様となります。</p>
            </div>
            <img src="http://25663cc9bda9549d.main.jp/aistudio/door/jtotte.JPG" alt="J型取手" className="w-full h-auto rounded-b-xl shadow-sm" />
          </div>
        </div>
      )}
      {isInfoModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/10 backdrop-blur-md p-4 animate-in fade-in" onClick={() => setIsInfoModalOpen(false)}>
           <div className="relative bg-white p-2 rounded-2xl shadow-2xl max-w-5xl w-full animate-in zoom-in border border-[#E5E5E7]" onClick={(e) => e.stopPropagation()}>
             <button className="absolute -top-12 right-0 text-white hover:text-[#E5E5E7] transition-all p-2" onClick={() => setIsInfoModalOpen(false)}>
               <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
             </button>
            <img src="http://25663cc9bda9549d.main.jp/aistudio/door/hirakigatte.jpg" alt="吊元説明" className="w-full h-auto rounded-xl shadow-sm" />
          </div>
        </div>
      )}
      {isWakuModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/10 backdrop-blur-md p-4 animate-in fade-in" onClick={() => setIsWakuModalOpen(false)}>
           <div className="relative bg-white p-2 rounded-2xl shadow-2xl max-w-5xl w-full animate-in zoom-in border border-[#E5E5E7]" onClick={(e) => e.stopPropagation()}>
             <button className="absolute -top-12 right-0 text-white hover:text-[#E5E5E7] transition-all p-2" onClick={() => setIsWakuModalOpen(false)}>
               <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
             </button>
            <img src="http://25663cc9bda9549d.main.jp/aistudio/door/waku.jpg" alt="枠仕様説明" className="w-full h-auto rounded-xl shadow-sm" />
          </div>
        </div>
      )}
      {isHabakiModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/10 backdrop-blur-md p-4 animate-in fade-in" onClick={() => setIsHabakiModalOpen(false)}>
          <div className="relative bg-white p-2 rounded-2xl shadow-2xl max-w-md w-full animate-in zoom-in border border-[#E5E5E7]" onClick={(e) => e.stopPropagation()}>
            <button className="absolute -top-12 right-0 text-white hover:text-[#E5E5E7] transition-all p-2" onClick={() => setIsHabakiModalOpen(false)}>
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
            <div className="bg-[#F5F5F7] p-5 border-b border-[#E5E5E7] rounded-t-xl">
              <h4 className="text-center font-bold text-[#1D1D1F] tracking-tight">巾木 仕様詳細</h4>
            </div>
            <img src="http://25663cc9bda9549d.main.jp/aistudio/door/slimhabaki.JPG" alt="スリム巾木説明" className="w-full h-auto rounded-b-xl shadow-sm" />
          </div>
        </div>
      )}
      {isCornerHabakiModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/10 backdrop-blur-md p-4 animate-in fade-in" onClick={() => setIsCornerHabakiModalOpen(false)}>
           <div className="relative bg-white p-2 rounded-2xl shadow-2xl max-w-md w-full animate-in zoom-in border border-[#E5E5E7]" onClick={(e) => e.stopPropagation()}>
            <button className="absolute -top-12 right-0 text-white hover:text-[#E5E5E7] transition-all p-2" onClick={() => setIsCornerHabakiModalOpen(false)}>
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
            <div className="bg-[#F5F5F7] p-5 border-b border-[#E5E5E7] rounded-t-xl">
              <h4 className="text-center font-bold text-[#1D1D1F] tracking-tight">スリムコーナー巾木 詳細</h4>
            </div>
            <img src="http://25663cc9bda9549d.main.jp/aistudio/door/cornerslimhabaki.JPG" alt="スリムコーナー巾木説明" className="w-full h-auto rounded-b-xl" />
          </div>
        </div>
      )}
      {isDoorStopperSvModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/10 backdrop-blur-md p-4 animate-in fade-in" onClick={() => setIsDoorStopperSvModalOpen(false)}>
           <div className="relative bg-white p-2 rounded-2xl shadow-2xl max-w-md w-full animate-in zoom-in border border-[#E5E5E7]" onClick={(e) => e.stopPropagation()}>
            <button className="absolute -top-12 right-0 text-white hover:text-[#E5E5E7] transition-all p-2" onClick={() => setIsDoorStopperSvModalOpen(false)}>
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
            <div className="bg-[#F5F5F7] p-5 border-b border-[#E5E5E7] rounded-t-xl">
              <h4 className="text-center font-bold text-[#1D1D1F] tracking-tight">マグネット式ドアストッパー(サテンニッケル) 詳細</h4>
            </div>
            <img src="http://25663cc9bda9549d.main.jp/aistudio/door/toatariSV.JPG" alt="サテンニッケル" className="w-full h-auto rounded-b-xl" />
          </div>
        </div>
      )}
      {isDoorStopperBkModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/10 backdrop-blur-md p-4 animate-in fade-in" onClick={() => setIsDoorStopperBkModalOpen(false)}>
           <div className="relative bg-white p-2 rounded-2xl shadow-2xl max-w-md w-full animate-in zoom-in border border-[#E5E5E7]" onClick={(e) => e.stopPropagation()}>
            <button className="absolute -top-12 right-0 text-white hover:text-[#E5E5E7] transition-all p-2" onClick={() => setIsDoorStopperBkModalOpen(false)}>
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
            <div className="bg-[#F5F5F7] p-5 border-b border-[#E5E5E7] rounded-t-xl">
              <h4 className="text-center font-bold text-[#1D1D1F] tracking-tight">マグネット式ドアストッパー(マットブラック) 詳細</h4>
            </div>
            <img src="http://25663cc9bda9549d.main.jp/aistudio/door/toatariBK.JPG" alt="マットブラック" className="w-full h-auto rounded-b-xl" />
          </div>
        </div>
      )}
      {isColorModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/10 backdrop-blur-md p-4 animate-in fade-in" onClick={() => setIsColorModalOpen(false)}>
          <div className="relative bg-white p-2 rounded-2xl shadow-2xl max-w-5xl w-full animate-in zoom-in flex flex-col items-center border border-[#E5E5E7]" onClick={(e) => e.stopPropagation()}>
            <button className="absolute -top-12 right-0 text-white hover:text-[#E5E5E7] transition-all p-2" onClick={() => setIsColorModalOpen(false)}>
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
            <div className="bg-[#F5F5F7] p-5 border-b border-[#E5E5E7] w-full rounded-t-xl">
              <h4 className="text-center font-bold text-[#1D1D1F] tracking-tight">扉カラー 一覧</h4>
            </div>
            <img src="http://25663cc9bda9549d.main.jp/aistudio/door/Doorcolor.jpg" alt="扉カラー一覧" className="w-[60%] h-auto rounded-xl my-8 shadow-sm" />
          </div>
        </div>
      )}
      {deleteTargetId && (
        <div className="fixed inset-0 z-[500] flex items-center justify-center bg-black/10 backdrop-blur-md p-4 animate-in fade-in" onClick={cancelDeleteDoor}>
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-8 border border-[#E5E5E7] animate-in zoom-in" onClick={e => e.stopPropagation()}>
            <p className="text-[#1D1D1F] text-base font-bold mb-8 tracking-tight text-center">このWD行を削除してもよろしいですか？</p>
            <div className="flex justify-center gap-4">
              <button 
                onClick={confirmDeleteDoor}
                className="bg-red-500 hover:bg-red-600 text-white px-8 py-2.5 rounded-lg font-bold transition-all shadow-sm active:scale-[0.98]"
              >
                削除
              </button>
              <button 
                onClick={cancelDeleteDoor}
                className="bg-[#F5F5F7] hover:bg-[#E5E5E7] text-[#1D1D1F] px-8 py-2.5 rounded-lg font-bold transition-all border border-[#E5E5E7] shadow-sm active:scale-[0.98]"
              >
                キャンセル
              </button>
            </div>
          </div>
        </div>
      )}

      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 backdrop-blur-md p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-6xl w-full overflow-hidden animate-in zoom-in flex flex-col max-h-[90vh] border border-[#E5E5E7]">
            <div className="bg-[#F5F5F7] px-6 py-4 text-[#1D1D1F] font-semibold text-lg flex items-center justify-between shrink-0 border-b border-[#E5E5E7]">
              <div className="flex items-center gap-3 tracking-tight">
                <svg className="w-5 h-5 text-[#0071E3]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4" /></svg>
                初期設定
              </div>
              <button 
                onClick={() => setIsPasswordModalOpen(true)}
                className="bg-[#1D1D1F] hover:bg-black text-white px-3 py-1.5 rounded-md flex items-center gap-2 transition-all shadow-sm group"
                title="商品データの管理・画像の登録"
              >
                <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4m0 5c0 2.21-3.582 4-8 4s-8-1.79-8-4" /></svg>
                <span className="text-[10px] font-medium text-white/80 group-hover:text-white">管理者</span>
              </button>
            </div>
            <div className="p-8 overflow-y-auto custom-scrollbar bg-white">
              <div className="flex flex-col lg:flex-row gap-8">
                
                <div className="flex-1 lg:max-w-[40%] flex flex-col">
                  <h3 className="font-semibold text-[#1D1D1F] text-base mb-6 tracking-tight">基本設定の入力</h3>
                  <div className="space-y-6">
                    <div className="space-y-4">
                       <div className="grid grid-cols-1 gap-4">
                        <div className="space-y-1.5">
                          <label className="text-[11px] font-medium text-[#86868B] ml-1">会社名</label>
                          <input type="text" className="w-full border border-[#E5E5E7] rounded-md p-2 text-sm text-[#1D1D1F] focus:ring-1 focus:ring-[#0071E3] outline-none transition-all bg-[#F5F5F7]/30" placeholder="株式会社 〇〇" value={initialSettings.company} onChange={e => setInitialSettings(p => ({...p, company: e.target.value}))} />
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-[11px] font-medium text-[#86868B] ml-1">現場名</label>
                          <input type="text" className="w-full border border-[#E5E5E7] rounded-md p-2 text-sm text-[#1D1D1F] focus:ring-1 focus:ring-[#0071E3] outline-none transition-all bg-[#F5F5F7]/30" placeholder="〇〇様邸" value={initialSettings.siteName} onChange={e => setInitialSettings(p => ({...p, siteName: e.target.value}))} />
                        </div>
                        <div className="grid grid-cols-2 gap-4">
                          <div className="space-y-1.5">
                            <label className="text-[11px] font-medium text-[#86868B] ml-1">ご担当者様名</label>
                            <input type="text" className="w-full border border-[#E5E5E7] rounded-md p-2 text-sm text-[#1D1D1F] focus:ring-1 focus:ring-[#0071E3] outline-none transition-all bg-[#F5F5F7]/30" placeholder="山田 太郎" value={initialSettings.contactName} onChange={e => setInitialSettings(p => ({...p, contactName: e.target.value}))} />
                          </div>
                          <div className="space-y-1.5">
                            <label className="text-[11px] font-medium text-[#86868B] ml-1">電話番号</label>
                            <input type="text" className="w-full border border-[#E5E5E7] rounded-md p-2 text-sm text-[#1D1D1F] focus:ring-1 focus:ring-[#0071E3] outline-none transition-all bg-[#F5F5F7]/30" placeholder="090-0000-0000" value={initialSettings.phone} onChange={e => setInitialSettings(p => ({...p, phone: e.target.value}))} />
                          </div>
                        </div>
                        <div className="space-y-1.5 mt-4">
                          <label className="text-[11px] font-medium text-[#86868B] ml-1">メールアドレス</label>
                          <input type="email" className="w-full border border-[#E5E5E7] rounded-md p-2 text-sm text-[#1D1D1F] focus:ring-1 focus:ring-[#0071E3] outline-none transition-all bg-[#F5F5F7]/30" placeholder="example@email.com" value={initialSettings.email || ''} onChange={e => setInitialSettings(p => ({...p, email: e.target.value}))} />
                        </div>
                      </div>
                    </div>
                    <div className="border-t border-[#E5E5E7] pt-6 space-y-4">
                      <div className="space-y-1.5">
                        <label className="text-[11px] font-medium text-[#86868B] ml-1">標準高さ</label>
                        <select className="w-full border border-[#E5E5E7] rounded-md p-2 text-sm text-[#1D1D1F] focus:ring-1 focus:ring-[#0071E3] outline-none transition-all bg-white" value={initialSettings.defaultHeight} onChange={e => setInitialSettings(p => ({...p, defaultHeight: e.target.value}))}><option value="H2000">H2000</option><option value="H2200">H2200</option><option value="H2400">H2400</option></select>
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-[11px] font-medium text-[#86868B] ml-1">扉標準カラー</label>
                        <select className="w-full border border-[#E5E5E7] rounded-md p-2 text-sm text-[#1D1D1F] focus:ring-1 focus:ring-[#0071E3] outline-none transition-all bg-white" value={initialSettings.defaultDoorColor} onChange={e => setInitialSettings(p => ({...p, defaultDoorColor: e.target.value}))}>{COLORS.map(c => <option key={c} value={c}>{c}</option>)}</select>
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-[11px] font-medium text-[#86868B] ml-1">標準ハンドル</label>
                        <select className="w-full border border-[#E5E5E7] rounded-md p-2 text-sm text-[#1D1D1F] focus:ring-1 focus:ring-[#0071E3] outline-none transition-all bg-white" value={initialSettings.defaultHandleColor} onChange={e => setInitialSettings(p => ({...p, defaultHandleColor: e.target.value}))}>{SIMPLE_HANDLE_OPTIONS.map(c => <option key={c} value={c}>{c}</option>)}</select>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex-1 lg:border-l lg:pl-8 lg:border-[#E5E5E7] flex flex-col">
                   <div className="bg-[#F5F5F7] border border-[#E5E5E7] rounded-2xl p-6 shadow-sm mb-6">
                    <h3 className="font-bold text-[#1D1D1F] flex items-center gap-2 mb-4 text-base border-b border-[#E5E5E7] pb-3 tracking-tight">
                      <svg className="w-5 h-5 text-[#0071E3]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                      見積書のご入力について
                    </h3>
                    <div className="space-y-4">
                      <ul className="space-y-2 text-xs text-[#1D1D1F] font-medium leading-relaxed">
                        <li className="flex gap-2">
                           <span className="text-[#0071E3] shrink-0 font-bold">•</span>
                           <span><span className="font-bold text-[#1D1D1F]">納品希望日</span>：玄関収納、巾木の納品日が枠(①)か本体(②)か要確認。</span>
                        </li>
                        <li className="flex gap-2">
                           <span className="text-[#0071E3] shrink-0 font-bold">•</span>
                           <span><span className="font-bold text-[#1D1D1F]">天井PB厚</span>：下地材サイズに影響するため確認してください。</span>
                        </li>
                        <li className="flex gap-2">
                           <span className="text-[#0071E3] shrink-0 font-bold">•</span>
                           <span><span className="font-bold text-[#1D1D1F]">特寸入力</span>：リストの高さ/幅の「特寸」を選択して入力。</span>
                        </li>
                      </ul>

                      <div className="bg-white p-5 rounded-xl border border-[#E5E5E7] shadow-sm">
                        <p className="text-[11px] font-bold text-[#1D1D1F] mb-3 flex items-center gap-2 tracking-tight">
                          <svg className="w-4 h-4 text-[#0071E3]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                          枠オプション設定について
                        </p>
                        <p className="text-[10px] text-[#86868B] mb-4 leading-relaxed font-medium">
                          ドア下開口（アンダーカット）や枠伸長は、リスト内「枠仕様」欄の設定ボタン
                          <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#F5F5F7] text-[#86868B] border border-[#E5E5E7] mx-1">
                            <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924-1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                          </span>
                          から設定可能です。
                        </p>
                         <div className="grid grid-cols-2 gap-4">
                          <div className="text-center group">
                            <div className="overflow-hidden rounded-xl border border-[#E5E5E7] shadow-sm mb-2 bg-[#F5F5F7] h-24 flex items-center justify-center p-2">
                              <img src="http://25663cc9bda9549d.main.jp/aistudio/door/kaikou.jpg" alt="ドア下開口" className="max-h-full w-auto object-contain mix-blend-multiply group-hover:scale-110 transition-all duration-500" />
                            </div>
                            <p className="text-[10px] font-bold text-[#1D1D1F]">ドア下開口</p>
                          </div>
                          <div className="text-center group">
                            <div className="overflow-hidden rounded-xl border border-[#E5E5E7] shadow-sm mb-2 bg-[#F5F5F7] h-24 flex items-center justify-center p-2">
                              <img src="http://25663cc9bda9549d.main.jp/aistudio/door/wakuencho.jpg" alt="枠伸長" className="max-h-full w-auto object-contain mix-blend-multiply group-hover:scale-110 transition-all duration-500" />
                            </div>
                            <p className="text-[10px] font-bold text-[#1D1D1F]">枠伸長</p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                  
                   <div className="bg-[#F5F5F7] border border-[#E5E5E7] rounded-2xl p-6 shadow-sm mt-auto">
                    <h3 className="font-bold text-[#1D1D1F] flex items-center gap-2 mb-4 text-base border-b border-[#E5E5E7] pb-3 tracking-tight">
                      <svg className="w-5 h-5 text-[#86868B]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>
                      ご注文〜納品の流れ
                    </h3>
                    <div className="relative pt-3 px-1">
                      <div className="absolute top-[13px] left-4 right-4 h-px bg-[#E5E5E7] -z-0"></div>
                      
                      <div className="flex justify-between items-start relative z-10">
                        {[
                          { label: "見積・依頼", sub: "お客様", color: "bg-[#0071E3]" },
                          { label: "図面確認", sub: "柏木工", color: "bg-[#86868B]" },
                          { label: "正式発注", sub: "お客様", color: "bg-[#1D1D1F]", active: true },
                          { label: "製作", sub: "中2週〜", color: "bg-[#86868B]" },
                          { label: "納品", sub: "1次・2次", color: "bg-[#0071E3]" },
                        ].map((step, idx) => (
                          <div key={idx} className="flex flex-col items-center gap-2 group w-14">
                            <div className={`w-6 h-6 rounded-full ${step.color} text-white text-[10px] font-bold flex items-center justify-center shadow-sm ring-4 ring-[#F5F5F7] group-hover:scale-125 transition-all`}>
                              {idx + 1}
                            </div>
                            <div className="flex flex-col items-center">
                              <span className={`text-[10px] font-bold ${step.active ? 'text-[#0071E3]' : 'text-[#1D1D1F]'} leading-tight whitespace-nowrap`}>
                                {step.label}
                              </span>
                              <span className="text-[9px] text-[#86868B] leading-none scale-90 whitespace-nowrap font-medium">{step.sub}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

              </div>
            </div>
            
            <div className="p-6 bg-[#F5F5F7] flex justify-end border-t border-[#E5E5E7] shrink-0">
              <button onClick={handleStart} className="bg-[#1D1D1F] hover:bg-black text-white px-8 py-2.5 rounded-md text-sm font-medium transition-all active:scale-95 flex items-center gap-2 shadow-sm">
                <span>入力を開始する</span>
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 7l5 5m0 0l-5 5m5-5H6" /></svg>
              </button>
            </div>
          </div>
        </div>
      )}
      
       <div className={`max-w-[1550px] mx-auto p-12 bg-white border border-[#E5E5E7] shadow-sm my-12 transition-opacity duration-500 rounded-2xl ${isModalOpen || isEstimateModalOpen || isOrderFlowModalOpen || isMailModalOpen || isValidationModalOpen || isPbModalOpen ? 'opacity-0 h-0 overflow-hidden' : 'opacity-100'} ${isPbModalOpen || isEstimateModalOpen ? 'print:hidden' : ''}`}>
        <div className="flex justify-between items-center mb-10 border-b border-[#E5E5E7] pb-6">
          <div className="shrink-0 mr-4">
            <h1 className="text-2xl font-bold text-[#1D1D1F] tracking-tight whitespace-nowrap">柏木工 オリジナルドア 発注書</h1>
            <p className="text-sm text-[#86868B] mt-1">Ordering System v1.1</p>
          </div>
          <div className="flex gap-4 shrink-0 relative">
            <div className="relative">
              <button 
                onClick={() => setIsMenuOpen(!isMenuOpen)}
                className="bg-[#1D1D1F] hover:bg-black text-white px-5 py-2 rounded-md text-xs font-medium flex items-center gap-2 transition-all shadow-sm active:scale-95 whitespace-nowrap shrink-0"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 6h16M4 12h16M4 18h16" /></svg>
                メニュー
                <svg className={`w-3 h-3 transition-transform ${isMenuOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" /></svg>
              </button>

              {isMenuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setIsMenuOpen(false)}></div>
                  <div className="absolute top-full right-0 mt-2 w-64 bg-white rounded-2xl shadow-2xl border border-[#E5E5E7] z-50 overflow-hidden py-2 animate-in fade-in zoom-in duration-200">
                    <button 
                      onClick={() => { setIsOrderFlowModalOpen(true); setIsMenuOpen(false); }}
                      className="w-full text-left px-5 py-3 hover:bg-[#F5F5F7] text-[#1D1D1F] font-bold flex items-center gap-3 transition-all"
                    >
                      <svg className="w-5 h-5 text-[#0071E3]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 18l-6-6m0 0l6-6m-6 6h18" /></svg>
                      注文フロー確認
                    </button>
                    <button 
                      onClick={() => { handleOpenEstimate(); setIsMenuOpen(false); }}
                      className="w-full text-left px-5 py-3 hover:bg-[#F5F5F7] text-[#1D1D1F] font-bold flex items-center gap-3 transition-all"
                    >
                      <svg className="w-5 h-5 text-[#0071E3]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                      見積書作成
                    </button>
                    <button 
                      onClick={() => { setIsPbModalOpen(true); setIsMenuOpen(false); }}
                      className="w-full text-left px-5 py-3 hover:bg-[#F5F5F7] text-[#1D1D1F] font-bold flex items-center gap-3 transition-all"
                    >
                      <svg className="w-5 h-5 text-[#0071E3]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                      プレゼンボード
                    </button>
                    <button 
                      onClick={() => { handleBatchExport(); setIsMenuOpen(false); }}
                      className="w-full text-left px-5 py-3 hover:bg-[#F5F5F7] text-[#1D1D1F] font-bold flex items-center gap-3 transition-all"
                    >
                      <svg className="w-5 h-5 text-[#0071E3]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 7v8a2 2 0 002 2h6M8 7V5a2 2 0 012-2h4.586a1 1 0 01.707.293l4.414 4.414a1 1 0 01.293.707V15a2 2 0 01-2 2h-2M8 7H6a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2v-2" /></svg>
                      詳細図一括出力
                    </button>
                    <div className="h-px bg-[#E5E5E7] my-1 mx-2"></div>
                    <button 
                      onClick={handleInstallApp}
                      className="w-full text-left px-5 py-3 hover:bg-[#0071E3]/[0.05] text-[#0071E3] font-bold flex items-center gap-3 transition-all"
                    >
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" /></svg>
                      {showUpdate ? 'アプリを更新する' : 'アプリをインストール'}
                    </button>
                  </div>
                </>
              )}
            </div>

            <div className="h-10 w-px bg-gray-200 mx-1 self-center shrink-0"></div>
            
            <button 
              onClick={handleSaveJson}
              className="bg-white text-[#1D1D1F] border border-[#E5E5E7] hover:bg-[#F5F5F7] px-5 py-2 rounded-md text-xs font-medium flex items-center gap-2 transition-all shadow-sm active:scale-95 whitespace-nowrap shrink-0"
            >
              <svg className="w-4 h-4 text-[#86868B]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4" /></svg>
              保存
            </button>
            <label className="bg-white text-[#1D1D1F] border border-[#E5E5E7] hover:bg-[#F5F5F7] px-5 py-2 rounded-md text-xs font-medium flex items-center gap-2 transition-all shadow-sm active:scale-95 cursor-pointer whitespace-nowrap shrink-0">
              <svg className="w-4 h-4 text-[#86868B]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
              読込
              <input type="file" accept=".json,.kashiwa" onChange={handleLoadJson} className="hidden" />
            </label>
          </div>
        </div>

         <div className="grid grid-cols-5 gap-4 mb-12 bg-[#F5F5F7]/50 p-8 rounded-xl border border-[#E5E5E7]">
          <div className="space-y-1.5">
            <label className="text-[10px] font-semibold text-[#86868B] ml-1 uppercase tracking-wider">会社名</label>
            <input type="text" className="w-full border border-[#E5E5E7] rounded-md p-2 bg-white text-sm text-[#1D1D1F] focus:ring-1 focus:ring-[#0071E3] outline-none transition-all" placeholder="会社名" value={order.customerInfo.company} onChange={e => setOrder(p => ({...p, customerInfo: {...p.customerInfo, company: e.target.value}}))} />
          </div>
          <div className="space-y-1.5">
            <label className="text-[10px] font-semibold text-[#86868B] ml-1 uppercase tracking-wider">現場名</label>
            <input type="text" className="w-full border border-[#E5E5E7] rounded-md p-2 bg-white text-sm text-[#1D1D1F] focus:ring-1 focus:ring-[#0071E3] outline-none transition-all" placeholder="〇〇様邸" value={order.customerInfo.siteName} onChange={e => setOrder(p => ({...p, customerInfo: {...p.customerInfo, siteName: e.target.value}}))} />
          </div>
          <div className="space-y-1.5">
            <label className="text-[10px] font-semibold text-[#86868B] ml-1 uppercase tracking-wider">ご担当者様名</label>
            <input type="text" className="w-full border border-[#E5E5E7] rounded-md p-2 bg-white text-sm text-[#1D1D1F] focus:ring-1 focus:ring-[#0071E3] outline-none transition-all" placeholder="ご担当者名" value={order.customerInfo.contactName} onChange={e => setOrder(p => ({...p, customerInfo: {...p.customerInfo, contactName: e.target.value}}))} />
          </div>
          <div className="space-y-1.5">
            <label className="text-[10px] font-semibold text-[#86868B] ml-1 uppercase tracking-wider">電話番号</label>
            <input type="text" className="w-full border border-[#E5E5E7] rounded-md p-2 bg-white text-sm text-[#1D1D1F] focus:ring-1 focus:ring-[#0071E3] outline-none transition-all" placeholder="電話番号" value={order.customerInfo.phone} onChange={e => setOrder(p => ({...p, customerInfo: {...p.customerInfo, phone: e.target.value}}))} />
          </div>
          <div className="space-y-1.5">
            <label className="text-[10px] font-semibold text-[#86868B] ml-1 uppercase tracking-wider">メールアドレス</label>
            <input type="email" className="w-full border border-[#E5E5E7] rounded-md p-2 bg-white text-sm text-[#1D1D1F] focus:ring-1 focus:ring-[#0071E3] outline-none transition-all" placeholder="example@email.com" value={order.customerInfo.email || ''} onChange={e => setOrder(p => ({...p, customerInfo: {...p.customerInfo, email: e.target.value}}))} />
          </div>
          <div className="space-y-1.5 col-span-2">
            <label className="text-[10px] font-semibold text-[#86868B] ml-1 uppercase tracking-wider">納品先住所</label>
            <div className="flex gap-3">
              <div className="w-1/3 shrink-0">
                <select 
                  className={`w-full border rounded-md p-2 text-sm text-[#1D1D1F] focus:ring-1 outline-none transition-all ${!addressPart.prefecture && order.customerInfo.address ? 'border-red-200 focus:ring-red-500 bg-red-50' : 'border-[#E5E5E7] focus:ring-[#0071E3] bg-white'}`}
                  value={addressPart.prefecture}
                  onChange={(e) => handlePrefectureChange(e.target.value)}
                >
                  <option value="">都道府県</option>
                  {shippingFees.map(fee => (
                    <option key={fee.id} value={fee.prefecture}>{fee.prefecture}</option>
                  ))}
                </select>
              </div>
              <div className="flex-1">
                <input 
                  type="text" 
                  className="w-full border border-[#E5E5E7] rounded-md p-2 text-sm text-[#1D1D1F] focus:ring-1 focus:ring-[#0071E3] outline-none bg-white transition-all"
                  placeholder="市区町村・番地・マンション名など" 
                  value={addressPart.detail} 
                  onChange={(e) => handleAddressDetailChange(e.target.value)} 
                />
              </div>
            </div>
            {order.customerInfo.address && order.shipping === 0 && (
              <p className="text-xs text-red-500 font-bold mt-1 animate-pulse">
                ※ 都道府県名が正しく選択されていないため、送料が計算できません。
              </p>
            )}
          </div>
          <div className="space-y-1 col-span-1 relative">
             <label className="text-[10px] font-bold text-gray-400 ml-1 uppercase tracking-wider">納品希望日</label>
             <div className="space-y-2">
                <div className="flex flex-col gap-1 p-2 border rounded-lg bg-white shadow-sm">
                  <BusinessDatePicker 
                    value={order.customerInfo.deliveryDate1} 
                    onChange={date => setOrder(p => ({...p, customerInfo: {...p.customerInfo, deliveryDate1: date}}))}
                    label="① ドア枠"
                    colorClass="bg-blue-600"
                  />
                  {(hasBaseboard || hasStorage) && (
                    <div className="flex items-center gap-4 ml-1 pl-2 border-l-2 border-blue-100">
                      {hasBaseboard && (
                        <label className="flex items-center gap-1.5 text-xs cursor-pointer hover:bg-gray-50 p-1 rounded transition-colors">
                          <input type="checkbox" checked={order.customerInfo.delivery1Selection.baseboard} onChange={e => handleDeliveryItemChange(1, 'baseboard', e.target.checked)} className="rounded text-blue-600 focus:ring-blue-500" />
                          <span className="font-bold text-gray-600">巾木</span>
                        </label>
                      )}
                      {hasStorage && (
                        <label className="flex items-center gap-1.5 text-xs cursor-pointer hover:bg-gray-50 p-1 rounded transition-colors">
                          <input type="checkbox" checked={order.customerInfo.delivery1Selection.storage} onChange={e => handleDeliveryItemChange(1, 'storage', e.target.checked)} className="rounded text-blue-600 focus:ring-blue-500" />
                          <span className="font-bold text-gray-600">玄関収納</span>
                        </label>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-1 p-2 border rounded-lg bg-white shadow-sm">
                  <BusinessDatePicker 
                    value={order.customerInfo.deliveryDate2} 
                    onChange={date => setOrder(p => ({...p, customerInfo: {...p.customerInfo, deliveryDate2: date}}))}
                    label="② ドア本体"
                    colorClass="bg-green-600"
                  />
                  {(hasBaseboard || hasStorage) && (
                    <div className="flex items-center gap-4 ml-1 pl-2 border-l-2 border-green-100">
                      {hasBaseboard && (
                        <label className="flex items-center gap-1.5 text-xs cursor-pointer hover:bg-gray-50 p-1 rounded transition-colors">
                          <input type="checkbox" checked={order.customerInfo.delivery2Selection.baseboard} onChange={e => handleDeliveryItemChange(2, 'baseboard', e.target.checked)} className="rounded text-green-600 focus:ring-green-500" />
                          <span className="font-bold text-gray-600">巾木</span>
                        </label>
                      )}
                      {hasStorage && (
                        <label className="flex items-center gap-1.5 text-xs cursor-pointer hover:bg-gray-50 p-1 rounded transition-colors">
                          <input type="checkbox" checked={order.customerInfo.delivery2Selection.storage} onChange={e => handleDeliveryItemChange(2, 'storage', e.target.checked)} className="rounded text-green-600 focus:ring-green-500" />
                          <span className="font-bold text-gray-600">玄関収納</span>
                        </label>
                      )}
                    </div>
                  )}
                </div>
             </div>
          </div>
          <div className="space-y-1">
            <label className="text-[10px] font-bold text-gray-400 ml-1 uppercase tracking-wider">天井PB厚</label>
            <div className="flex flex-col gap-1">
              <select 
                className={`w-full border rounded-lg p-2.5 bg-white font-medium focus:ring-1 outline-none ${order.customerInfo.ceilingPB === '15.0' ? 'border-red-300 text-red-600 focus:ring-red-500' : 'focus:ring-blue-500'}`} 
                value={order.customerInfo.ceilingPB} 
                onChange={handleCeilingPbChange}
              >
                {PB_OPTIONS.map(opt => (
                  <option key={opt} value={opt}>{opt}㎜</option>
                ))}
              </select>
              {order.customerInfo.ceilingPB === '15.0' && (
                <p className="text-[10px] font-bold text-red-600 bg-red-50 p-1 rounded text-center">
                  別途ご相談ください。
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="flex justify-between items-center mb-6 border-l-2 border-[#1D1D1F] pl-4 mt-12">
          <h3 className="text-lg font-semibold text-[#1D1D1F] tracking-tight">内部建具</h3>
        </div>

        <div className="mb-12 overflow-x-auto rounded-xl border border-[#E5E5E7] shadow-sm">
          <table className="w-full border-collapse min-w-[1380px] bg-white">
            <thead className="bg-[#F5F5F7] text-[#86868B] text-[10px] uppercase font-semibold text-center border-b border-[#E5E5E7]">
              <tr>
                <th className="p-3 w-12 border-r border-[#E5E5E7]">No.</th>
                <th className="w-[96px] min-w-[96px] border-r border-[#E5E5E7]">WD番号</th>
                <th className="w-[106px] border-r border-[#E5E5E7]">部屋名</th>
                <th className="w-[218px] border-r border-[#E5E5E7]">建具種類</th>
                <th className="w-[186px] border-r border-[#E5E5E7]">デザイン</th>
                <th className="w-[50px] border-r border-[#E5E5E7]">幅</th>
                <th className="w-[50px]">高さ</th>
                <th className="w-[122px]">枠仕様</th>
                <th className="w-[135px]">
                  <div className="flex items-center justify-center gap-1">
                    <span>吊元</span>
                    <button
                      onClick={() => setIsInfoModalOpen(true)}
                      className="no-print bg-blue-500 hover:bg-blue-400 text-white rounded-full w-4 h-4 flex items-center justify-center text-[10px] transition-colors shadow-sm"
                      title="吊元の説明を表示"
                    >
                      i
                    </button>
                  </div>
                </th>
                <th className="w-[170px]">
                  <div className="flex items-center justify-center gap-1">
                    <span>扉カラー</span>
                    <button
                      onClick={() => setIsColorModalOpen(true)}
                      className="no-print bg-blue-500 hover:bg-blue-400 text-white rounded-full w-4 h-4 flex items-center justify-center text-[10px] transition-colors shadow-sm"
                      title="扉カラー一覧を表示"
                    >
                      i
                    </button>
                  </div>
                </th>
                <th className="w-[170px]">枠カラー</th>
                <th className="w-48">
                  <div className="flex items-center justify-center gap-1">
                    <span>ハンドル</span>
                    <button
                      onClick={() => setIsHardwareModalOpen(true)}
                      className="no-print bg-blue-500 hover:bg-blue-400 text-white rounded-full w-4 h-4 flex items-center justify-center text-[10px] transition-colors shadow-sm"
                      title="ハンドル・ハードウェア一覧を表示"
                    >
                      i
                    </button>
                  </div>
                </th>
                <th className="w-24">備考</th>
                <th className="w-[90px]">価格 (円)</th>
                <th className="w-32">操作</th>
              </tr>
            </thead>
            <tbody>
              {order.doors.map((door, idx) => {
                const otherUsedWdNumbers = order.doors
                  .map((d, dIdx) => ({ id: d.id, wd: d.wdNumber || `WD${dIdx + 1}` }))
                  .filter(item => item.id !== door.id)
                  .map(item => item.wd);
                return (
                  <DoorRow 
                    key={door.id} 
                    index={idx} 
                    door={door} 
                    updateDoor={updateDoor} 
                    removeDoor={removeDoor} 
                    initialSettings={initialSettings} 
                    onShowHandleImage={() => setIsHandleModalOpen(true)}
                    siteName={order.customerInfo.siteName}
                    priceList={priceList}
                    otherUsedWdNumbers={otherUsedWdNumbers}
                    totalDoors={order.doors.length}
                  />
                );
              })}
            </tbody>
          </table>
          <div className="p-4 bg-[#F5F5F7] border-t border-[#E5E5E7] flex justify-between items-center">
            <button 
              onClick={addDoorRow} 
              className="flex items-center gap-2 bg-white hover:bg-black/[0.02] text-[#1D1D1F] px-5 py-2 rounded-md text-xs font-medium transition-all border border-[#E5E5E7] shadow-sm active:scale-95"
            >
              <svg className="w-4 h-4 text-[#86868B]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4" /></svg>
              行を追加
            </button>
            <div className="flex items-baseline gap-2">
              <span className="text-xs font-semibold text-[#86868B]">建具合計:</span>
              <div className="text-2xl font-bold text-[#1D1D1F] tracking-tight font-mono">¥{totals.doorSubtotal.toLocaleString()}</div>
            </div>
          </div>
        </div>

        <div className="relative">
          {showStorageBubble && (
            <div className="absolute top-0 left-28 z-20 bg-red-600 text-white p-3 rounded-lg shadow-lg text-xs font-bold animate-bounce">
              <div className="flex justify-between items-start gap-2">
                <span className="leading-tight">どちらかの納品希望日の<br/>どちらかを選択してください</span>
                <button onClick={() => setIsStorageGuideOpen(false)} className="text-white hover:text-red-200 ml-2 text-lg leading-none">×</button>
              </div>
              <div className="absolute -bottom-2 left-4 w-4 h-4 bg-red-600 rotate-45"></div>
            </div>
          )}
          <EntranceStorageSection 
            storage={order.storage} 
            updateStorage={u => setOrder(p => ({...p, storage: {...p.storage, ...u}}))} 
            siteName={order.customerInfo.siteName} 
            storageTypes={storageTypes}
            storageOptionPrices={storageOptionPrices}
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start mt-12">
          <div className="border border-[#E5E5E7] p-8 rounded-xl bg-white shadow-sm flex flex-col h-full relative">
            <div className="flex-grow relative">
              <h3 className="text-lg font-semibold border-l-2 border-[#1D1D1F] pl-4 mb-8 text-[#1D1D1F] tracking-tight">
                巾木・造作材
              </h3>
              <div className="divide-y divide-[#E5E5E7]">
                {order.baseboards.map((b,i) => {
                  const isDoorStopper = b.product.includes('マグネット式ドアストッパー');
                  if (isDoorStopper) return null;
                  
                  return (
                    <div key={i} className="flex flex-col xl:flex-row justify-between items-center py-5 first:pt-0 last:border-0">
                      <div className="flex flex-col mb-3 xl:mb-0 w-full xl:w-auto">
                        <div className="flex items-center gap-3">
                          <span className="font-semibold text-sm text-[#1D1D1F]">{b.product}</span>
                          {b.product === 'スリムコーナー巾木' ? (
                            <button
                              onClick={() => setIsCornerHabakiModalOpen(true)}
                              className="no-print bg-[#0071E3] hover:bg-[#0077ED] text-white rounded-full w-4 h-4 flex items-center justify-center text-[10px] transition-colors shadow-sm shrink-0"
                              title="コーナー巾形の詳細を表示"
                            >
                              i
                            </button>
                          ) : b.product.includes('スリム巾木') ? (
                            <button
                              onClick={() => setIsHabakiModalOpen(true)}
                              className="no-print bg-[#0071E3] hover:bg-[#0077ED] text-white rounded-full w-4 h-4 flex items-center justify-center text-[10px] transition-colors shadow-sm shrink-0"
                              title="巾形の詳細を表示"
                            >
                              i
                            </button>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-3 mt-2">
                          {i === 0 ? (
                            <select
                              value={b.color}
                              onChange={(e) => {
                                const newColor = e.target.value;
                                setOrder(prev => ({
                                  ...prev,
                                  baseboards: prev.baseboards.map(board => {
                                    if (board.product.includes('マグネット式ドアストッパー')) return board;
                                    return { ...board, color: newColor };
                                  })
                                }));
                              }}
                              className="text-[11px] font-medium text-[#1D1D1F] bg-[#F5F5F7] border border-[#E5E5E7] rounded px-2 py-1 outline-none focus:ring-1 focus:ring-[#0071E3] cursor-pointer"
                            >
                              {COLORS.map(c => <option key={c} value={c}>{c}</option>)}
                            </select>
                          ) : (
                            <span className="text-[11px] font-medium px-2 py-1 rounded bg-[#F5F5F7] border border-[#E5E5E7] text-[#86868B]" title="スリム巾木の色と連動します">
                              {b.color}
                            </span>
                          )}
                          {b.product.includes('3960') && b.quantity > 0 && (
                            <span className="text-[11px] font-semibold text-[#0071E3] bg-[#0071E3]/[0.05] px-2 py-1 rounded">
                              換算: {(b.quantity * 3.96).toFixed(2)}m
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-6 w-full xl:w-auto justify-between xl:justify-end">
                        <span className="text-xs font-medium whitespace-nowrap text-[#86868B]">単価 ¥{b.unitPrice.toLocaleString()}</span>
                        <div className="flex items-center gap-1">
                          <input 
                            type="number" 
                            min="0" 
                            className="w-16 border border-[#E5E5E7] rounded-md text-center h-8 text-sm font-medium focus:ring-1 focus:ring-[#0071E3] outline-none bg-white text-[#1D1D1F]" 
                            value={b.quantity} 
                            onChange={e => { 
                              const val = Math.max(0, parseInt(e.target.value)||0);
                              setOrder(p=>({
                                ...p, 
                                baseboards: p.baseboards.map((board, idx) => idx === i ? {...board, quantity: val} : board)
                              })); 
                            }} 
                          />
                          <span className="text-[11px] font-medium text-[#86868B]">{b.unit}</span>
                        </div>
                        <span className="text-sm font-semibold font-mono whitespace-nowrap w-[110px] text-right text-[#1D1D1F]">¥{(b.unitPrice * b.quantity).toLocaleString()}</span>
                      </div>
                    </div>
                  );
                })}

                <div className="py-6 border-b border-[#E5E5E7] last:border-0">
                  <h4 className="font-semibold text-sm text-[#1D1D1F] mb-5 tracking-tight uppercase tracking-widest text-[10px]">マグネット式ドアストッパー</h4>
                  <div className="space-y-5">
                    {order.baseboards.map((b, i) => {
                      if (!b.product.includes('マグネット式ドアストッパー')) return null;
                      const isDisabled = !hasHingedDoor;
                      const isSv = b.product.includes('サテンニッケル');
                      return (
                        <div key={i} className={`flex flex-col xl:flex-row justify-between items-center pl-4 ${isDisabled ? 'opacity-30 grayscale pointer-events-none' : ''}`}>
                          <div className="flex items-center gap-3 mb-3 xl:mb-0 w-full xl:w-auto">
                            <span className="text-[11px] font-medium px-2 py-1 rounded bg-[#F5F5F7] border border-[#E5E5E7] text-[#1D1D1F]">
                              {isSv ? 'サテンニッケル' : 'マットブラック'}
                            </span>
                            <button
                              onClick={() => !isDisabled && (isSv ? setIsDoorStopperSvModalOpen(true) : setIsDoorStopperBkModalOpen(true))}
                              className={`no-print bg-[#0071E3] hover:bg-[#0077ED] text-white rounded-full w-4 h-4 flex items-center justify-center text-[10px] transition-colors shadow-sm shrink-0 ${isDisabled ? 'cursor-not-allowed opacity-50' : ''}`}
                              title={`ドアストッパー(${isSv ? 'サテンニッケル' : 'マットブラック'})の詳細を表示`}
                              disabled={isDisabled}
                            >
                              i
                            </button>
                          </div>
                          <div className="flex items-center gap-6 w-full xl:w-auto justify-between xl:justify-end">
                            <span className="text-xs font-medium whitespace-nowrap text-[#86868B]">単価 ¥{b.unitPrice.toLocaleString()}</span>
                            <div className="flex items-center gap-1">
                              <input 
                                type="number" 
                                min="0" 
                                disabled={isDisabled}
                                className="w-16 border border-[#E5E5E7] rounded-md text-center h-8 text-sm font-medium focus:ring-1 focus:ring-[#0071E3] outline-none bg-white text-[#1D1D1F]" 
                                value={b.quantity} 
                                onChange={e => { 
                                  const val = Math.max(0, parseInt(e.target.value)||0);
                                  setOrder(p=>({
                                    ...p, 
                                    baseboards: p.baseboards.map((board, idx) => idx === i ? {...board, quantity: val} : board)
                                  })); 
                                }} 
                              />
                              <span className="text-[11px] font-medium text-[#86868B]">{b.unit}</span>
                            </div>
                            <span className="text-sm font-semibold font-mono whitespace-nowrap w-[110px] text-right text-[#1D1D1F]">¥{(b.unitPrice * b.quantity).toLocaleString()}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
            <div className="mt-6 pt-6 border-t border-[#E5E5E7] flex justify-end items-baseline gap-3">
              <span className="text-xs font-semibold text-[#86868B]">造作材合計:</span>
              <div className="text-2xl font-bold text-[#1D1D1F] tracking-tight font-mono">¥{totals.baseboardSubtotal.toLocaleString()}</div>
            </div>
          </div>

          <div className="bg-[#F5F5F7] p-10 rounded-xl border border-[#E5E5E7] flex flex-col justify-between relative shadow-sm">
            <div className="w-full space-y-4 mb-10">
                <div className="flex justify-between items-center border-b border-[#E5E5E7] pb-4">
                    <span className="text-[#86868B] font-semibold text-sm">配送点数</span>
                    <span className="text-lg font-bold font-mono text-[#1D1D1F]">{totals.totalPoints} <span className="text-xs font-medium text-[#86868B]">点</span></span>
                </div>
                <div className="flex justify-between items-center border-b border-[#E5E5E7] pb-4">
                    <div className="flex flex-col">
                      <span className="text-[#86868B] font-semibold text-sm">運搬諸経費</span>
                      {totals.isShippingDiscounted && !totals.isShippingSeparate && (
                        <span className="text-[10px] text-[#0071E3] font-semibold leading-tight mt-0.5">送料算定点数 ({totals.totalPoints}/10)</span>
                      )}
                    </div>
                    <span className="text-lg font-bold font-mono text-[#1D1D1F]">{totals.isShippingSeparate ? '【別途】' : `¥${totals.finalShipping.toLocaleString()}`}</span>
                </div>
                <div className="flex justify-between items-center py-1">
                    <span className="text-[#86868B] font-semibold text-sm">小計 (税抜)</span>
                    <span className="text-lg font-bold font-mono text-[#1D1D1F]">¥{totals.subtotal.toLocaleString()}</span>
                </div>
                <div className="flex justify-between items-center py-1">
                    <span className="text-[#86868B] font-semibold text-sm">消費税 (10%)</span>
                    <span className="text-lg font-bold font-mono text-[#1D1D1F]">¥{totals.tax.toLocaleString()}</span>
                </div>
            </div>

            <div className="flex justify-between items-end pt-8 border-t border-[#E5E5E7]">
                <p className="text-[#1D1D1F] font-bold text-sm tracking-tight uppercase tracking-widest text-[10px]">下代合計金額（税込）</p>
                <p className="text-4xl xl:text-5xl font-bold font-mono tracking-tighter leading-none text-[#0071E3]">¥{totals.total.toLocaleString()}</p>
            </div>
          </div>
        </div>

        <div className="mt-20 text-[10px] text-[#86868B] border-t border-[#E5E5E7] pt-10 flex flex-col items-center gap-2">
          <p className="font-semibold uppercase tracking-[0.2em] text-[#1D1D1F]">Kashiwa-f Ordering System</p>
          <p className="font-medium">Copyright © Kashiwa-f Co., Ltd. All Rights Reserved.</p>
        </div>
      </div>
    </div>
  );
};

export default App;
