# The embed worker's model (NEWS-481): llama.cpp's llama-server with EmbeddingGemma 2, the same
# build and model file the VPS test used (NEWS-479). Both are baked in and checked by hash, so the
# container needs no volume and no internet access. compose.embed.yaml runs it.
FROM mirror.gcr.io/library/ubuntu:24.04
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
ADD --checksum=sha256:20bc773e5520fd593df1cd7f51d9845f4b7e565296fbda940db739727358ba83 \
  https://github.com/ggml-org/llama.cpp/releases/download/b13368/llama-b13368-bin-ubuntu-x64.tar.gz /tmp/llama.tar.gz
RUN mkdir /opt/llama && tar -xzf /tmp/llama.tar.gz -C /opt/llama --strip-components=1 && rm /tmp/llama.tar.gz
ADD --checksum=sha256:2188ac1deca4b77dffefd603c2776a9d76d9d74ec01841392982ebb840b09135 --chmod=0444 \
  https://huggingface.co/ggml-org/embeddinggemma-2-GGUF/resolve/6ea3e3a309d12a4779cfda98b8c19800d2d5da71/embeddinggemma-2-Q8_0.gguf /opt/model.gguf
USER nobody
EXPOSE 8080
# The settings are the test's, except the host: the container has only private networks. The alias is
# what the worker checks (SERVED_MODEL in mvp/server/src/embed/embedClient.ts): change it with the model.
CMD ["nice", "-n", "19", "/opt/llama/llama-server", \
  "-m", "/opt/model.gguf", "--alias", "embeddinggemma-2-q8_0", "--embeddings", "--pooling", "mean", \
  "-t", "1", "-tb", "1", "--parallel", "1", "-c", "8192", "-b", "8192", "-ub", "8192", \
  "--cache-ram", "0", "--no-webui", "--offline", "--host", "0.0.0.0", "--port", "8080"]
