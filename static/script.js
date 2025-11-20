let mediaRecorder;
let audioChunks = [];
let isRecording = false;
let chunkInterval;
let recordingStartTime;

const recordBtn = document.getElementById('recordBtn');
const clearBtn = document.getElementById('clearBtn');
const transcriptionDiv = document.getElementById('transcription');
const statusDiv = document.getElementById('status');
const loader = document.getElementById('loader');

// Обработчик кнопки записи
recordBtn.addEventListener('click', async () => {
    if (!isRecording) {
        await startRecording();
    } else {
        await stopRecording();
    }
});

// Обработчик кнопки очистки
clearBtn.addEventListener('click', () => {
    transcriptionDiv.textContent = '';
    statusDiv.textContent = '';
    statusDiv.className = 'status';
});

// Начало записи
async function startRecording() {
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        
        // Пробуем использовать audio/webm, если не поддерживается - webm
        let mimeType = 'audio/webm';
        if (MediaRecorder.isTypeSupported('audio/wav')) {
            mimeType = 'audio/wav';
        } else if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
            mimeType = 'audio/webm;codecs=opus';
        }
        
        mediaRecorder = new MediaRecorder(stream, { mimeType: mimeType });
        audioChunks = [];
        recordingStartTime = Date.now();

        mediaRecorder.ondataavailable = (event) => {
            if (event.data.size > 0) {
                audioChunks.push(event.data);
            }
        };

        mediaRecorder.onstop = () => {
            // Это событие срабатывает при каждой остановке для чанка
            // Останавливаем треки только если пользователь действительно остановил запись
            if (!isRecording) {
                stream.getTracks().forEach(track => track.stop());
                
                if (chunkInterval) {
                    clearInterval(chunkInterval);
                    chunkInterval = null;
                }
                
                statusDiv.textContent = 'Запись завершена';
                statusDiv.className = 'status active';
            }
        };

        // Запускаем запись
        mediaRecorder.start();
        
        // Создаем интервал для остановки/запуска записи каждые 5 секунд
        // Это создает валидные WebM файлы для каждого сегмента
        // 5 секунд - оптимально для качественной транскрибации без галлюцинаций
        chunkInterval = setInterval(async () => {
            if (mediaRecorder && mediaRecorder.state === 'recording' && isRecording) {
                // Останавливаем текущую запись
                mediaRecorder.stop();
                
                // Ждем немного для обработки
                await new Promise(resolve => setTimeout(resolve, 100));
                
                // Отправляем накопленные данные на транскрибацию
                if (audioChunks.length > 0) {
                    const audioBlob = new Blob(audioChunks, { type: mimeType });
                    transcribeAudioChunk(audioBlob);
                    audioChunks = [];
                }
                
                // Перезапускаем запись для следующего сегмента, если пользователь не остановил
                if (isRecording) {
                    mediaRecorder.start();
                }
            }
        }, 5000);  // 5 секунд - баланс между скоростью и качеством транскрибации

        isRecording = true;
        recordBtn.textContent = 'Остановить запись';
        recordBtn.classList.add('recording');
        statusDiv.textContent = 'Идет транскрибация в реальном времени...';
        statusDiv.className = 'status active';
    } catch (error) {
        console.error('Ошибка доступа к микрофону:', error);
        statusDiv.textContent = 'Ошибка доступа к микрофону';
        statusDiv.className = 'status error';
    }
}

// Остановка записи
async function stopRecording() {
    isRecording = false;
    
    if (chunkInterval) {
        clearInterval(chunkInterval);
        chunkInterval = null;
    }
    
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        mediaRecorder.stop();
        
        // Отправляем последние накопленные данные
        await new Promise(resolve => setTimeout(resolve, 200));
        
        if (audioChunks.length > 0) {
            const mimeType = mediaRecorder.mimeType || 'audio/webm';
            const audioBlob = new Blob(audioChunks, { type: mimeType });
            await transcribeAudioChunk(audioBlob);
            audioChunks = [];
        }
        
        recordBtn.textContent = 'Начать запись';
        recordBtn.classList.remove('recording');
    }
}

// Отправка аудио чанка на сервер для транскрибации в реальном времени
async function transcribeAudioChunk(audioBlob) {
    const formData = new FormData();
    const extension = audioBlob.type.includes('wav') ? 'wav' : 'webm';
    formData.append('audio', audioBlob, `chunk_${Date.now()}.${extension}`);

    try {
        const response = await fetch('/transcribe', {
            method: 'POST',
            body: formData
        });

        const result = await response.json();

        if (result.success && result.text.trim()) {
            // Добавляем новый текст к существующему
            if (transcriptionDiv.textContent) {
                transcriptionDiv.textContent += ' ' + result.text.trim();
            } else {
                transcriptionDiv.textContent = result.text.trim();
            }
            
            // Прокручиваем вниз
            transcriptionDiv.scrollTop = transcriptionDiv.scrollHeight;
            
            // Обновляем статус времени записи
            const elapsed = Math.floor((Date.now() - recordingStartTime) / 1000);
            statusDiv.textContent = `Запись ${elapsed}с | Транскрибация в реальном времени...`;
            statusDiv.className = 'status active';
        }
    } catch (error) {
        console.error('Ошибка транскрибации чанка:', error);
        // Не показываем ошибку пользователю, чтобы не прерывать запись
    }
}

// Проверка доступности API
if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    statusDiv.textContent = 'Ваш браузер не поддерживает запись аудио';
    statusDiv.className = 'status error';
    recordBtn.disabled = true;
}
