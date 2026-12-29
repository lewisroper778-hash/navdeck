namespace NavdeckEfb;

// One SimConnect data definition: the variables asked for, and which of them the simulator accepted.
// SimConnect leaves a variable it does not know out of its answers and moves the others up, so the answers must be
// matched to the accepted names. (3.1.0 asked for one name that does not exist, and every reading was thrown away.)
internal sealed class SimVarSet
{
    private readonly (string Name, string Unit)[] _vars;
    private readonly List<int> _accepted = new();

    public SimVarSet((string Name, string Unit)[] vars) { _vars = vars; Reset(); }

    public IReadOnlyList<(string Name, string Unit)> Vars => _vars;

    public void Reset()
    {
        _accepted.Clear();
        for (var i = 0; i < _vars.Length; i++) _accepted.Add(i);
    }

    // The simulator does not know this variable. Returns its name the first time.
    public string? Reject(int index) => _accepted.Remove(index) ? _vars[index].Name : null;

    // Values in the order of Vars, NaN for the ones the simulator does not have. Null when the answer is incomplete.
    public double[]? Read(double[] answer)
    {
        if (answer.Length < _accepted.Count || _accepted.Count == 0) return null;
        var values = new double[_vars.Length];
        Array.Fill(values, double.NaN);
        for (var i = 0; i < _accepted.Count; i++) values[_accepted[i]] = answer[i];
        return values;
    }
}
