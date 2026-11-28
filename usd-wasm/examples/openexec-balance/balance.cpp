#include "pxr/base/tf/staticTokens.h"
#include "pxr/exec/exec/registerSchema.h"
#include "pxr/exec/vdf/context.h"

PXR_NAMESPACE_USING_DIRECTIVE

TF_DEFINE_PRIVATE_TOKENS(
    _scale,
    ((left, "balance:leftMass"))
    ((right, "balance:rightMass"))
    ((torque, "balance:torque"))
    ((angle, "balance:angle"))
);

EXEC_REGISTER_COMPUTATIONS_FOR_SCHEMA(ExampleBalanceAPI)
{
    // Both pans are one metre from the pivot. Positive Z raises the right pan.
    self.AttributeExpression(_scale->torque)
        .Inputs(Prim().AttributeValue<double>(_scale->left),
                Prim().AttributeValue<double>(_scale->right))
        .Callback(+[](const VdfContext &ctx) -> double {
            return 9.81 * (ctx.GetInputValue<double>(_scale->left)
                         - ctx.GetInputValue<double>(_scale->right));
        });

    // A calibrated indicator with two degrees of travel per newton-metre.
    self.AttributeExpression(_scale->angle)
        .Inputs(Prim().AttributeValue<double>(_scale->torque))
        .Callback(+[](const VdfContext &ctx) -> double {
            return 2.0 * ctx.GetInputValue<double>(_scale->torque);
        });
}
