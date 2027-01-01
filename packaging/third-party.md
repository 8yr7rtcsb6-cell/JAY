# Licences

JAY Mark I, version 0.7.0.

## JAY itself

**JAY's own code is under the MIT licence.** You may use, change and pass it on, also commercially.

**The installers as a whole are under the GNU General Public License, version 3.** They contain [eSpeak NG](https://github.com/espeak-ng/espeak-ng), which turns words into sounds for JAY's voices and comes under that licence. It is inside `sherpa-onnx` and `phonemizer`. In practice this means:

- You may use, copy, change and pass on the installers, also for money
- Whoever passes them on has to offer the complete source code under the same licence, and must not add limits of their own
- There is no warranty

The full text is in `GPL-3.0.txt`, beside this file in JAY's `resources/docs` folder. JAY's source comes from wherever you got the installer. The source of eSpeak NG as used here is in [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) and [phonemizer.js](https://github.com/xenova/phonemizer.js).

## Comes with JAY

| What | Used for | Licence |
|---|---|---|
| [Electron](https://www.electronjs.org), with Chromium, Node.js and FFmpeg | The window and everything under it | MIT and others. Their full list is in `LICENSES.chromium.html` in JAY's folder. FFmpeg is LGPL-2.1 |
| [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) | Voices, “Hey JAY” | Apache-2.0, with eSpeak NG inside (GPL-3.0) |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime), inside sherpa-onnx | Running small models | MIT, © Microsoft Corporation |
| [Keyword spotting model](https://www.modelscope.cn/models/pkufool/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01) of the k2-fsa project | “Hey JAY” | Apache-2.0 |
| [Silero VAD](https://github.com/snakers4/silero-vad) | Hearing when someone speaks | MIT, © Silero Team |
| [Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) of the MediaPipe project | Hand tracking | Apache-2.0, © Google |
| Saira, by Omnibus-Type | The typeface | SIL Open Font License 1.1 |
| Price list from [LiteLLM](https://github.com/BerriAI/litellm) | What paid models cost | MIT, © Berri AI |

## Downloaded only when you ask

| What | Licence |
|---|---|
| [Whisper](https://github.com/openai/whisper) models in the format of [whisper.cpp](https://github.com/ggml-org/whisper.cpp) | MIT |
| [Piper voices](https://huggingface.co/rhasspy/piper-voices): Cori | Hi-Fi TTS dataset by NVIDIA, CC BY 4.0 |
| Alba | University of Edinburgh, CC BY 4.0 |
| Northern | OpenSLR 83, CC BY-SA 4.0 |
| Kristin, John and Norman | Public domain |
| Joe | CC0 |

| [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp), which makes pictures and videos, with ggml, libwebp and libwebm. Their licences come with it | MIT, BSD-3-Clause |
| [FLUX.2 klein 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B) and its [small decoder](https://huggingface.co/black-forest-labs/FLUX.2-small-decoder), by Black Forest Labs | Apache-2.0 |
| [Qwen3 4B](https://huggingface.co/Qwen/Qwen3-4B), by Alibaba Cloud | Apache-2.0 |
| [Wan2.2 TI2V 5B](https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B), by the Wan team, and [FastWan2.2](https://huggingface.co/FastVideo/FastWan2.2-TI2V-5B-FullAttn-Diffusers), by FastVideo | Apache-2.0 |
| [TAEHV](https://github.com/madebyollin/taehv), a small decoder for quick videos, by Ollin Boer Bohan | MIT |
| [UMT5 XXL](https://huggingface.co/google/umt5-xxl), by Google | Apache-2.0 |

AI models that you download through Ollama have their own licences. Ollama shows them with `ollama show`.

## Separate programs

JAY starts Ollama, Blender and OrcaSlicer when you have installed them. They aren't part of JAY. Their names, and those of Claude, ChatGPT, Gemini and the other services, belong to their owners. JAY isn't connected with or endorsed by any of them.
