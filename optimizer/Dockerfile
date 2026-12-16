FROM python:3.14-slim
# Print logs straight away (no buffering) and do not write .pyc files.
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY *.py ./
# The trained model is not in the image (the dataset has no license, so it is not shared).
# Docker Compose mounts the optimizer/artifacts folder here instead.
RUN mkdir artifacts data && useradd --create-home app && chown app artifacts data
USER app
EXPOSE 8000
# --no-access-log: request_log.py already writes one structured line per request.
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
