const imageInput = document.getElementById('imageInput');
const captureButton = document.getElementById('captureButton');
const preview = document.getElementById('preview');
const status = document.getElementById('status');
const statusText = document.getElementById('statusText');
const resultCard = document.getElementById('resultCard');
const alertBox = document.getElementById('alert');
const plantName = document.getElementById('plantName');
const bonusInfo = document.getElementById('bonusInfo');
const bonusBadge = document.getElementById('bonusBadge');
const confidenceLabel = document.getElementById('confidenceLabel');
const confidenceFill = document.getElementById('confidenceFill');
const featuresList = document.getElementById('featuresList');
const similarAlert = document.getElementById('similarAlert');
const rawText = document.getElementById('rawText');
const saveButton = document.getElementById('saveButton');
const savedList = document.getElementById('savedList');
const emptyState = document.getElementById('emptyState');
const clearAllButton = document.getElementById('clearAllButton');
const reanalyzeButton = document.getElementById('reanalyzeButton');

const GEMINI_API_KEY = "AIzaSyB_vSa_6m_GV5m-Ekpk6NaJ53eUlXMqCuU";
const GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent";

const DB_NAME = "plant-olympiad-db";
const STORE_NAME = "results";
const DB_VERSION = 1;

let currentResult = null;
let currentImageBlob = null;
let dbPromise = null;

captureButton.addEventListener('click', () => imageInput.click());

imageInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    showAlert("");
    setLoading(true);
    setStatus("사진 압축 중...");
    resetResult();

    const reader = new FileReader();
    reader.onload = (evt) => {
        preview.src = evt.target.result;
        preview.style.display = 'block';
    };
    reader.readAsDataURL(file);

    try {
        const compressed = await compressImage(file);
        currentImageBlob = compressed.blob;

        setStatus("AI 분석 중...");
        const base64Data = await blobToBase64(compressed.blob);
        const response = await fetchWithRetry(`${GEMINI_ENDPOINT}?key=${GEMINI_API_KEY}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(buildGeminiPayload(base64Data, compressed.mimeType))
        }, 1);

        if (!response.ok) {
            const errorData = await safeJson(response);
            const message = errorData?.error || "서버 오류가 발생했습니다.";
            throw new Error(message);
        }

        const data = await response.json();
        const text = extractGeminiText(data);
        setStatus("결과 대조 중...");
        renderResult(parseAiResponse(text), text);
    } catch (error) {
        if (isNetworkError(error)) {
            if (currentImageBlob) {
                await savePendingCapture();
                await renderSavedList();
            }
            showAlert("현재 오프라인입니다. 사진은 저장되었으니 나중에 인터넷이 연결되면 다시 분석하세요.");
        } else {
            showAlert("분석 중 오류가 발생했습니다. 네트워크 상태를 확인하거나 잠시 후 다시 시도해 주세요.");
        }
        rawText.style.display = 'none';
        resultCard.style.display = 'none';
        console.error(error);
    } finally {
        setLoading(false);
    }
});

function setLoading(isLoading) {
    status.style.display = isLoading ? 'flex' : 'none';
    captureButton.disabled = isLoading;
}

function setStatus(message) {
    statusText.textContent = message;
}

function resetResult() {
    plantName.textContent = '-';
    bonusInfo.textContent = '-';
    bonusBadge.style.display = 'none';
    bonusBadge.classList.remove('danger');
    confidenceLabel.textContent = '-';
    confidenceLabel.classList.remove('confidence-safe', 'confidence-warn', 'confidence-risk');
    confidenceFill.style.width = '0%';
    featuresList.innerHTML = '';
    similarAlert.style.display = 'none';
    rawText.style.display = 'none';
    resultCard.style.display = 'none';
    saveButton.disabled = true;
    currentResult = null;
}

function showAlert(message) {
    if (!message) {
        alertBox.style.display = 'none';
        alertBox.textContent = '';
        return;
    }
    alertBox.textContent = message;
    alertBox.style.display = 'block';
}

function parseAiResponse(text) {
    const parsed = extractJsonObject(text);
    if (!parsed) return null;
    return parsed;
}

function extractJsonObject(text) {
    for (let i = 0; i < text.length; i += 1) {
        if (text[i] !== '{') continue;
        let depth = 0;
        for (let j = i; j < text.length; j += 1) {
            if (text[j] === '{') depth += 1;
            if (text[j] === '}') depth -= 1;
            if (depth === 0) {
                const candidate = text.slice(i, j + 1);
                const parsed = safeParse(candidate);
                if (parsed && typeof parsed === "object") {
                    return parsed;
                }
                break;
            }
        }
    }
    return null;
}

function renderResult(data, raw) {
    resultCard.style.display = 'block';

    if (!data) {
        plantName.textContent = '분석 결과를 구조화하지 못했습니다.';
        bonusInfo.textContent = '원문 응답을 확인해 주세요.';
        rawText.textContent = raw;
        rawText.style.display = 'block';
        saveButton.disabled = true;
        return;
    }

    currentResult = data;
    const combinedName = data.scientific_name && data.scientific_name !== "미상"
        ? `${data.plant_name} (${data.scientific_name})`
        : `${data.plant_name}`;
    plantName.textContent = combinedName;

    const isBonus = Boolean(data.bonus);
    const reason = data.bonus_reason || "해당 없음";
    bonusInfo.textContent = isBonus ? `가산점 대상 - ${reason}` : "해당 없음";

    if (isBonus) {
        bonusBadge.style.display = 'inline-flex';
        if (reason.includes("멸종") || reason.includes("위기")) {
            bonusBadge.classList.add('danger');
            bonusBadge.textContent = "🚨 멸종위기";
        } else {
            bonusBadge.textContent = "⭐ 가산점 대상";
        }
    }

    featuresList.innerHTML = '';
    const features = Array.isArray(data.features) ? data.features : [];
    features.slice(0, 5).forEach((feature) => {
        const li = document.createElement('li');
        li.textContent = feature || '';
        featuresList.appendChild(li);
    });
    applyConfidence(data.confidence);
    renderSimilarWarning(data.similar_warning, data.confidence);
    saveButton.disabled = false;
}

function applyConfidence(value) {
    const confidence = Number.isFinite(Number(value)) ? Math.max(0, Math.min(100, Number(value))) : null;
    if (confidence === null) {
        confidenceLabel.textContent = "확신도 정보 없음";
        confidenceLabel.classList.add('confidence-warn');
        confidenceFill.style.width = '0%';
        return;
    }
    confidenceFill.style.width = `${confidence}%`;
    confidenceLabel.textContent = `확신도 ${confidence}%`;
    confidenceLabel.classList.remove('confidence-safe', 'confidence-warn', 'confidence-risk');
    if (confidence >= 80) {
        confidenceLabel.classList.add('confidence-safe');
        confidenceFill.style.background = '#16a34a';
    } else if (confidence >= 50) {
        confidenceLabel.classList.add('confidence-warn');
        confidenceFill.style.background = '#f59e0b';
    } else {
        confidenceLabel.classList.add('confidence-risk');
        confidenceFill.style.background = '#ef4444';
    }
}

function renderSimilarWarning(message, confidence) {
    const isLow = Number.isFinite(Number(confidence)) && Number(confidence) < 50;
    if (message) {
        similarAlert.textContent = message;
        similarAlert.style.display = 'block';
        return;
    }
    if (isLow) {
        similarAlert.textContent = "확신도가 낮습니다. 유사종일 수 있으니 재촬영을 권장합니다.";
        similarAlert.style.display = 'block';
        return;
    }
    similarAlert.style.display = 'none';
}

async function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onerror = () => reject(request.error);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: "id" });
            }
        };
        request.onsuccess = () => resolve(request.result);
    });
    return dbPromise;
}

async function addResult(item) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const request = store.add(item);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function updateResult(item) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const request = store.put(item);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function deleteResult(id) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const request = store.delete(id);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}

async function clearResults() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const request = store.clear();
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}

async function getAllResults() {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject(request.error);
    });
}

async function renderSavedList() {
    const results = await getAllResults();
    savedList.innerHTML = '';
    if (results.length === 0) {
        emptyState.style.display = 'block';
        return;
    }
    emptyState.style.display = 'none';

    results
        .slice()
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0))
        .forEach((item) => {
            const wrapper = document.createElement('div');
            wrapper.className = 'saved-item';

            const top = document.createElement('div');
            top.className = 'saved-top';

            const img = document.createElement('img');
            img.className = 'thumb';
            img.alt = '저장된 사진';
            if (item.imageBlob) {
                const url = URL.createObjectURL(item.imageBlob);
                img.src = url;
                img.onload = () => URL.revokeObjectURL(url);
            }

            const text = document.createElement('div');
            const name = document.createElement('div');
            name.className = 'saved-name';
            name.textContent = item.name || '미상';

            const meta = document.createElement('div');
            meta.className = 'saved-meta';
            if (item.pending) {
                meta.textContent = "오프라인 저장됨 · 분석 대기";
            } else if (Number.isFinite(Number(item.confidence))) {
                meta.textContent = `${item.bonus ? "가산점 대상" : "가산점 해당 없음"} · 확신도 ${item.confidence}%`;
            } else {
                meta.textContent = item.bonus ? `가산점 대상 · ${item.bonusReason || '사유 확인 필요'}` : '가산점 해당 없음';
            }

            text.appendChild(name);
            text.appendChild(meta);

            top.appendChild(img);
            top.appendChild(text);

            const list = document.createElement('ul');
            list.className = 'saved-features';
            (item.features || []).slice(0, 3).forEach((feature) => {
                const li = document.createElement('li');
                li.textContent = feature;
                list.appendChild(li);
            });

            const time = document.createElement('div');
            time.className = 'saved-meta';
            time.textContent = item.createdAt;

            const deleteButton = document.createElement('button');
            deleteButton.className = 'danger-button';
            deleteButton.textContent = '삭제';
            deleteButton.addEventListener('click', async () => {
                await deleteResult(item.id);
                await renderSavedList();
            });

            wrapper.appendChild(top);
            if (list.childElementCount > 0) wrapper.appendChild(list);
            wrapper.appendChild(time);
            wrapper.appendChild(deleteButton);

            savedList.appendChild(wrapper);
        });
}

saveButton.addEventListener('click', async () => {
    if (!currentResult || !currentImageBlob) return;
    const name = currentResult.scientific_name && currentResult.scientific_name !== "미상"
        ? `${currentResult.plant_name} (${currentResult.scientific_name})`
        : `${currentResult.plant_name}`;
    await addResult({
        id: crypto.randomUUID(),
        name,
        bonus: Boolean(currentResult.bonus),
        bonusReason: currentResult.bonus_reason || "해당 없음",
        features: Array.isArray(currentResult.features) ? currentResult.features : [],
        confidence: Number.isFinite(Number(currentResult.confidence)) ? Number(currentResult.confidence) : null,
        similarWarning: currentResult.similar_warning || "",
        imageBlob: currentImageBlob,
        createdAt: new Date().toLocaleString('ko-KR'),
        createdAtMs: Date.now(),
        pending: false
    });
    await renderSavedList();
    showAlert("저장 완료! 아래 목록에서 확인할 수 있어요.");
});

clearAllButton.addEventListener('click', async () => {
    await clearResults();
    await renderSavedList();
    showAlert("모든 저장 항목을 삭제했습니다.");
});

renderSavedList().catch(console.error);

reanalyzeButton.addEventListener('click', async () => {
    const results = await getAllResults();
    const pendingItems = results.filter((item) => item.pending);
    if (pendingItems.length === 0) {
        showAlert("미분석 항목이 없습니다.");
        return;
    }

    setLoading(true);
    setStatus("미분석 항목 분석 중...");
    reanalyzeButton.disabled = true;
    try {
        for (const item of pendingItems) {
            if (!item.pending) continue;
            const base64Data = await blobToBase64(item.imageBlob);
            const response = await fetchWithRetry(`${GEMINI_ENDPOINT}?key=${GEMINI_API_KEY}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(buildGeminiPayload(base64Data, "image/jpeg"))
            }, 1);

            if (!response.ok) {
                continue;
            }

            const data = await response.json();
            const text = extractGeminiText(data);
            const parsed = parseAiResponse(text);
            if (!parsed) continue;

            item.pending = false;
            item.name = parsed.scientific_name && parsed.scientific_name !== "미상"
                ? `${parsed.plant_name} (${parsed.scientific_name})`
                : `${parsed.plant_name}`;
            item.bonus = Boolean(parsed.bonus);
            item.bonusReason = parsed.bonus_reason || "해당 없음";
            item.features = Array.isArray(parsed.features) ? parsed.features : [];
            item.confidence = Number.isFinite(Number(parsed.confidence)) ? Number(parsed.confidence) : null;
            item.similarWarning = parsed.similar_warning || "";
            await updateResult(item);
        }
    } catch (error) {
        console.error(error);
    } finally {
        await renderSavedList();
        reanalyzeButton.disabled = false;
        setLoading(false);
    }
});

async function savePendingCapture() {
    await addResult({
        id: crypto.randomUUID(),
        name: "분석 대기",
        bonus: false,
        bonusReason: "해당 없음",
        features: [],
        confidence: null,
        similarWarning: "",
        imageBlob: currentImageBlob,
        createdAt: new Date().toLocaleString('ko-KR'),
        createdAtMs: Date.now(),
        pending: true
    });
}

async function compressImage(file) {
    try {
        const bitmap = await createImageBitmap(file);
        const maxSize = 1280;
        const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await canvasToBlob(canvas, "image/jpeg", 0.82);
        return { blob, mimeType: "image/jpeg" };
    } catch {
        return { blob: file, mimeType: file.type || "image/jpeg" };
    }
}

function canvasToBlob(canvas, type, quality) {
    return new Promise((resolve) => {
        canvas.toBlob((blob) => resolve(blob), type, quality);
    });
}

async function blobToBase64(blob) {
    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result.split(',')[1]);
        reader.readAsDataURL(blob);
    });
}

function buildGeminiPayload(base64Data, mimeType) {
    return {
        contents: [
            {
                role: "user",
                parts: [
                    {
                        text: "이 식물의 이름(plant_name), 학명(scientific_name), 특징(features) 5가지, 가산점 여부(bonus: true/false), 가산점 사유(bonus_reason), 확신도(confidence: 0-100)를 JSON 형식으로만 응답해줘"
                    },
                    {
                        inlineData: {
                            mimeType,
                            data: base64Data
                        }
                    }
                ]
            }
        ]
    };
}

function extractGeminiText(data) {
    return data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
}

async function fetchWithRetry(url, options, retries) {
    try {
        const response = await fetch(url, options);
        if (!response.ok && retries > 0) {
            setStatus("네트워크 재시도 중...");
            return fetchWithRetry(url, options, retries - 1);
        }
        return response;
    } catch (error) {
        if (retries <= 0) throw error;
        setStatus("네트워크 재시도 중...");
        return fetchWithRetry(url, options, retries - 1);
    }
}

function isNetworkError(error) {
    if (!error) return false;
    if (navigator.onLine === false) return true;
    return error.name === "TypeError";
}

function safeParse(raw) {
    try {
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

async function safeJson(response) {
    try {
        return await response.json();
    } catch {
        return null;
    }
}
