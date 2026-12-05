FROM python:3.13-slim

ENV PYTHONUNBUFFERED=1
WORKDIR /app

# Solo ciò che serve a servire la pagina: niente test, docs, .git, data.
COPY server.py trainer.js index.html style.css ./
COPY trainer ./trainer
COPY js ./js
COPY vendor ./vendor
COPY spartiti ./spartiti

# Il DB (pianotrainer.db) sta fuori da /app (che il server pubblica via HTTP): volume montato su /data.
VOLUME /data
EXPOSE 8000

# 0.0.0.0 è l'indirizzo dentro il container; chi lo pubblica sull'host decide chi lo raggiunge (vedi docker-compose.yml).
CMD ["python3", "server.py", "--host", "0.0.0.0", "--port", "8000", "--data", "/data"]
