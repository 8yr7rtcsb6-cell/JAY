# Models that come with JAY

These files let JAY notice "Hey JAY" and hear when someone speaks. They were not changed.

| Files | What it is | Licence |
|---|---|---|
| `wake-*.onnx`, `wake-tokens.txt` | [Keyword spotting model](https://www.modelscope.cn/models/pkufool/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01) from the k2-fsa project, trained on GigaSpeech | Apache-2.0 |
| `vad.onnx` | [Silero VAD](https://github.com/snakers4/silero-vad), © Silero Team | MIT |

The Apache License 2.0 is in [LICENSE-APACHE.txt](LICENSE-APACHE.txt). Silero VAD comes under these terms:

> MIT License
>
> Copyright (c) 2020-present Silero Team
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
