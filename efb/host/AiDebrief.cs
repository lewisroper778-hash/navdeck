using System.Net;
using System.Net.Http.Headers;
using System.Reflection;
using System.Text.Json.Nodes;

namespace NavdeckEfb;

// Built-in AI debrief: the numbers of a closed flight go to Groq, which answers with a training captain's debrief
// (score, verdict, what went well, what to work on). The Groq key is added at build time from the GitHub secret
// EFB_GROQ_KEY, like the Discord webhooks; it is never in the source code. Without it, the NAVDECK Google script
// is asked instead (it can hold the key in its Script properties).
internal static class AiDebrief
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(120) };
    private const string Api = "https://api.groq.com/openai/v1";
    // Groq's free models (December 2026: 100 requests a day each, per Groq account). When the first has used its
    // allowance (or is busy), the second is asked, so the free allowance is about 200 debriefs a day.
    private const string Model = "openai/gpt-oss-120b";
    private const string SmallModel = "openai/gpt-oss-20b";

    public static readonly string? Key =
        typeof(AiDebrief).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>()
            .FirstOrDefault(a => a.Key == "GroqApiKey")?.Value?.Trim() is { Length: > 0 } k ? k : null;

    public static bool Available => Key is not null;

    private const string Prompt =
        "You are an experienced airline training captain debriefing a pilot after a flight in a flight simulator. " +
        "The user message holds the recorded facts of the flight. Judge it like a training captain: the landing (a touchdown of 60 to 240 fpm " +
        "is good, over 600 fpm is a hard landing), the approach, fuel management, punctuality and passenger comfort. Be honest but encouraging, " +
        "and only use the facts given. Answer with JSON only, in this shape: {\"score\": <whole number 1 to 10>, \"verdict\": \"<three to six words>\", " +
        "\"summary\": \"<two or three sentences>\", \"good\": [\"<short point>\"], \"improve\": [\"<short point>\"]}";

    // The same answer shape as the NAVDECK Google script: { ok, model, text } or { ok: false, error }.
    // prompt: the training captain's instructions sent by the EFB page (the same for every AI service); the short
    // built-in one is used when it is missing.
    public static async Task<JsonObject> AskAsync(string facts, string prompt, bool check, CancellationToken token)
    {
        if (Key is null) return Fail("The built-in AI is not set up in this version.");
        if (check)
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, Api + "/models");
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Key);
            using var res = await Http.SendAsync(req, token);
            return res.IsSuccessStatusCode ? new JsonObject { ["ok"] = true, ["model"] = Model }
                : Fail(res.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden ? "The built-in AI key was not accepted." : $"The AI service answered {(int)res.StatusCode}.");
        }
        if (facts.Length > 12000) facts = facts[..12000];
        var system = prompt.Length is > 100 and <= 6000 ? prompt : Prompt;

        var (status, text) = await PostAsync(Model, system, facts, token);
        var used = Model;
        if (status == HttpStatusCode.TooManyRequests) { used = SmallModel; (status, text) = await PostAsync(SmallModel, system, facts, token); }
        if (status != HttpStatusCode.OK)
            return Fail(status switch
            {
                HttpStatusCode.TooManyRequests => "The NAVDECK AI is busy. Try again in a few minutes.",
                HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden => "The built-in AI key was not accepted.",
                _ => $"The AI service answered {(int)status}.",
            });
        string content = "", model = "";
        try
        {
            var answer = JsonNode.Parse(text) as JsonObject;
            if (answer?["choices"] is JsonArray { Count: > 0 } choices) content = J.Str(choices[0]?["message"]?["content"]);
            model = J.Str(answer?["model"]);
        }
        catch (Exception) { /* not the answer we expected */ }
        if (content.Length == 0) return Fail("The AI service gave no answer.");
        return new JsonObject { ["ok"] = true, ["model"] = model.Length > 0 ? model : used, ["text"] = content };
    }

    private static async Task<(HttpStatusCode, string)> PostAsync(string model, string system, string facts, CancellationToken token)
    {
        var body = new JsonObject
        {
            ["model"] = model,
            ["temperature"] = 0.4,
            ["reasoning_effort"] = "medium",   // gpt-oss thinks before it answers: enough to link causes and effects
            ["max_completion_tokens"] = 3000,  // its thinking and the debrief; within the free 8,000 tokens a minute
            ["messages"] = new JsonArray(
                new JsonObject { ["role"] = "system", ["content"] = system },
                new JsonObject { ["role"] = "user", ["content"] = facts }),
        };
        using var req = new HttpRequestMessage(HttpMethod.Post, Api + "/chat/completions")
        {
            Content = new StringContent(body.ToJsonString(), System.Text.Encoding.UTF8, "application/json"),
        };
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", Key);
        using var res = await Http.SendAsync(req, token);
        return (res.StatusCode, await res.Content.ReadAsStringAsync(token));
    }

    private static JsonObject Fail(string error) => new() { ["ok"] = false, ["error"] = error };
}
