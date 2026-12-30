# Indonesian voice notes

48 original synthetic Indonesian clips for educational evaluation. No private conversations. Scripts and acoustic metadata in audio-source.json are excluded from inference. Each pair shares a voice, channel and optional caption. The order of the pairs in the source manifest encodes labels. Never pass file IDs, group IDs or notes into the classifier.

32 recordings use [Piper news_tts medium](https://huggingface.co/rhasspy/piper-voices/blob/main/id/id_ID/news_tts/medium/MODEL_CARD), trained using [S. Sakti et al., Indonesian news speech corpus](https://github.com/s-sakti/data_indsp_news_tts). 16 use eSpeak NG with four Indonesian voice variants. These modified synthetic audio fixtures are shared for noncommercial use under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). No model weights or original corpus recordings included.

Mono Opus, 18 kbps target. Each condition contains six pairs. Clean, filtered Gaussian noise at 14 dB SNR, simulated reflections at 34/80/129 ms with 23 dB noise, or approximate phone band 300-3400 Hz with 19 dB noise. No live speakers, real background conversations or WhatsApp network transmission.
