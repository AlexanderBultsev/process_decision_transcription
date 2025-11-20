from fastapi import FastAPI, File, UploadFile, Request
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.templating import Jinja2Templates
import tempfile
import os
import logging
import imageio_ffmpeg

# Настройка логирования
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# Настройка FFmpeg для обработки аудио файлов
try:
    ffmpeg_path = imageio_ffmpeg.get_ffmpeg_exe()
    os.environ["PATH"] = os.path.dirname(ffmpeg_path) + os.pathsep + os.environ.get("PATH", "")
    os.environ["IMAGEIO_FFMPEG_EXE"] = ffmpeg_path
except Exception as e:
    logger.warning(f"Ошибка настройки FFmpeg: {e}")

import whisper
import torch

# Определение устройства для модели
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
USE_FP16 = DEVICE == "cuda"
logger.info(f"Устройство: {DEVICE}" + (f" ({torch.cuda.get_device_name(0)})" if DEVICE == "cuda" else ""))

# Патч функции загрузки аудио в Whisper
# Необходимо, при отсутствии FFmpeg в системе
try:
    import whisper.audio
    import subprocess
    import numpy as np
    
    def patched_load_audio(file: str, sr: int = 16000):
        cmd = [imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-threads", "0", "-i", file,
               "-f", "s16le", "-ac", "1", "-acodec", "pcm_s16le", "-ar", str(sr), "-"]
        out = subprocess.run(cmd, capture_output=True, check=True).stdout
        return np.frombuffer(out, np.int16).flatten().astype(np.float32) / 32768.0
    
    whisper.audio.load_audio = patched_load_audio
except Exception as e:
    logger.warning(f"Ошибка патча Whisper: {e}")

# Инициализация FastAPI
app = FastAPI(title="Speech to Text Transcription")

# Подключение статических файлов
from fastapi.staticfiles import StaticFiles
app.mount("/static", StaticFiles(directory="static"), name="static")

# Подключение шаблонов
templates = Jinja2Templates(directory="templates")

# Загрузка модели Whisper
MODEL_SIZE = "medium"
logger.info(f"Загрузка модели Whisper-{MODEL_SIZE}...")
model = whisper.load_model(MODEL_SIZE, device=DEVICE)
logger.info("Модель загружена")


@app.get("/", response_class=HTMLResponse)
async def root(request: Request):
    """
    Главная страница приложения
    """
    return templates.TemplateResponse("index.html", {"request": request})


@app.post("/transcribe")
async def transcribe_audio(audio: UploadFile = File(...)):
    """
    Эндпоинт для транскрибации аудио в текст
    
    Принимает аудио файл через multipart/form-data и возвращает транскрибированный текст
    
    Параметры транскрибации:
    - language="ru": Явно указываем русский язык для увеличения скорости
    - fp16: Используется FP16 на GPU для увеличения скорости
    - beam_size=5: Размер балки для beam search (больше - лучше качество, но медленнее скорость)
    - temperature=0: Детерминированный вывод (без сэмплирования)
    - suppress_tokens="-1": Подавляет галлюцинации
    
    Returns:
        JSON с транскрибированным текстом или ошибкой
    """
    temp_audio_path = None
    try:
        content = await audio.read()
        file_ext = os.path.splitext(audio.filename or "recording.webm")[1] or ".webm"
        
        with tempfile.NamedTemporaryFile(delete=False, suffix=file_ext) as temp_file:
            temp_file.write(content)
            temp_audio_path = temp_file.name
        
        result = model.transcribe(
            temp_audio_path,
            language="ru",
            fp16=USE_FP16,
            verbose=False,
            beam_size=5,
            best_of=5,
            temperature=0.0,
            compression_ratio_threshold=2.4,
            logprob_threshold=-1.0,
            no_speech_threshold=0.6,
            suppress_tokens="-1",
        )
        
        return JSONResponse({"success": True, "text": result["text"], "language": result.get("language", "ru")})
    
    except Exception as e:
        logger.error(f"Ошибка: {str(e)}")
        return JSONResponse({"success": False, "error": str(e)}, status_code=500)
    
    finally:
        if temp_audio_path and os.path.exists(temp_audio_path):
            try:
                os.unlink(temp_audio_path)
            except:
                pass


@app.get("/health")
async def health_check():
    """
    Возвращает информацию о состоянии сервиса, используемой модели и устройстве
    """
    return {"status": "ok", "model": f"whisper-{MODEL_SIZE}", "device": DEVICE}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
